import asyncio
import dataclasses
import json
import logging
import os
import tempfile
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace as Obj

import asyncpg
import fakeredis
import httpx
import pytest

from backend import context as ctx
from backend import crowding as cr
from backend import db, events as ev, fleet, live, main, parameters, sources
from backend.collector import PARAMETERS_PERIOD_S, Collector
from backend.realtime import event_time
from backend.ridership import PARIS, Demand, Ridership
from tests.test_collector import (
    BASE,
    FakeClock,
    instant_sleep,
    make_empty_tracks,
    make_gtfs,
    make_sncf_delays_pb,
    make_sncf_gtfs,
    make_tourism_csv,
    make_tram_track,
    make_trip_update_pb,
    make_vehicle_pb,
    make_weather_json,
    run_async,
)

UTC = timezone.utc


@pytest.fixture(scope="module")
def pg_url():
    external = os.environ.get("TEST_DATABASE_URL")
    if external:
        if not external.split("?")[0].endswith("_test"):
            pytest.fail("TEST_DATABASE_URL doit désigner une base dont le nom finit par _test")
        yield external
        return
    import pgserver

    with tempfile.TemporaryDirectory(prefix="pgtest_param_") as tmp:
        with pgserver.get_server(tmp) as server:
            yield server.get_uri()


async def _reset_schema(url: str) -> asyncpg.Pool:
    pool = await db.connect(url)
    async with pool.acquire() as conn:
        await conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
    return pool


async def _fresh_pool(url: str) -> asyncpg.Pool:
    pool = await _reset_schema(url)
    await db.migrate(pool)
    return pool


def test_migrate_003_on_existing_001_002_and_replayed_twice(pg_url, tmp_path):
    """003_parameters.sql s'applique proprement après 001+002, est idempotente et laisse positions libre."""

    async def scenario():
        pool = await _reset_schema(pg_url)
        try:
            mig_dir = tmp_path / "mig001_002"
            mig_dir.mkdir()
            for name in ("001_initial.sql", "002_context.sql"):
                (mig_dir / name).write_text(
                    (db.MIGRATIONS_DIR / name).read_text(encoding="utf-8"),
                    encoding="utf-8",
                )
            assert await db.migrate(pool, migrations_dir=mig_dir) == [
                "001_initial.sql",
                "002_context.sql",
            ]

            day = date(2026, 6, 15)
            now = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
            await db.ensure_partitions(pool, day)
            await db.save_network(pool, [("1", "1", "Ligne 1", "tram", "#005CA9", "#FFFFFF")], [])
            await db.save_positions(pool, [(now, "INCONNU_1", "T1", "1", 43.6, 3.88, 90, 5.0)])
            await db.save_weather(pool, [(now, 25.0, 0.0, 15.0)])

            # Applique 003 à 006 puis rejoue une seconde fois.
            assert await db.migrate(pool) == [
                "003_parameters.sql",
                "004_bustram.sql",
                "005_punctuality.sql",
                "006_position_errors.sql",
                "007_jobs.sql",
                "008_job_orders.sql",
            ]
            assert await db.migrate(pool) == []

            # Données 001/002 intactes, et un véhicule absent du parc reste enregistrable dans positions.
            assert await pool.fetchval("SELECT count(*) FROM weather") == 1
            await db.save_positions(
                pool, [(now + timedelta(seconds=30), "INCONNU_2", "T1", "1", 43.61, 3.89, 90, 6.0)]
            )
            assert await pool.fetchval("SELECT count(*) FROM positions") == 2
        finally:
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_migrate_004_updates_existing_003_database_to_match_defaults(pg_url, tmp_path):
    """004_bustram.sql met à jour une base existante en 003 (parc 701-712 et setting) et reste idempotente."""

    async def scenario():
        pool = await _reset_schema(pg_url)
        try:
            mig_dir = tmp_path / "mig001_003"
            mig_dir.mkdir()
            for name in ("001_initial.sql", "002_context.sql", "003_parameters.sql"):
                (mig_dir / name).write_text(
                    (db.MIGRATIONS_DIR / name).read_text(encoding="utf-8"),
                    encoding="utf-8",
                )
            assert await db.migrate(pool, migrations_dir=mig_dir) == [
                "001_initial.sql",
                "002_context.sql",
                "003_parameters.sql",
            ]

            # Avant 004 : les bustrams 701-712 n'ont ni longueur ni livrée.
            before = await pool.fetchrow(
                """
                SELECT v.livery, m.length
                FROM vehicles v JOIN vehicle_models m ON m.id = v.model_id
                WHERE v.id = '705'
                """
            )
            assert before["length"] is None and before["livery"] is None

            # Applique 004 à 006 sur la base existante, puis rejoue une seconde fois.
            assert await db.migrate(pool) == [
                "004_bustram.sql",
                "005_punctuality.sql",
                "006_position_errors.sql",
                "007_jobs.sql",
                "008_job_orders.sql",
            ]
            assert await db.migrate(pool) == []

            now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
            rows = await db.load_parameters(pool, now)
            loaded, warnings = parameters.build_parameters(**rows, now=now)
            assert warnings == {}
            assert loaded == parameters.DEFAULTS
            for n in range(701, 713):
                model = loaded.model_of(str(n))
                assert model["length"] == 12.2
                assert str(model["length"]) == "12.2"
                assert model["livery"] == "ribbons"
            assert loaded.crowding.default_bustram_length_m == 12.2
        finally:
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_migration_values_strictly_match_code_defaults_and_fleet_models(pg_url):
    """Valeurs initiales de 003 == valeurs par défaut du code, table par table et clé par clé."""

    async def scenario():
        pool = await _fresh_pool(pg_url)
        try:
            now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
            rows = await db.load_parameters(pool, now)
            loaded, warnings = parameters.build_parameters(
                vehicles=rows["vehicles"],
                rail_stations=rows["rail_stations"],
                clubs=rows["clubs"],
                settings=rows["settings"],
                now=now,
            )
            assert warnings == {}
            assert loaded == parameters.DEFAULTS

            # 1. Parc : identique à fleet.MODELS pour chaque numéro, nombres et JSON compris.
            assert set(loaded.fleet) == set(fleet.MODELS)
            for vid, expected in fleet.MODELS.items():
                actual = loaded.model_of(vid)
                assert actual == expected, f"Divergence pour le véhicule {vid}"
                assert json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True)
            # Vérifie explicitement l'arrondi des `real` (pas de 40.900001525...).
            assert loaded.model_of("2001")["length"] == 40.9
            assert str(loaded.model_of("2001")["length"]) == "40.9"
            assert loaded.model_of("2031")["length"] == 32.5
            assert loaded.model_of("2070")["length"] == 42
            assert type(loaded.model_of("2070")["length"]) is int
            assert loaded.model_of("2101")["length"] == 43.7
            assert str(loaded.model_of("2101")["length"]) == "43.7"
            assert loaded.model_of("701")["length"] == 12.2
            assert str(loaded.model_of("701")["length"]) == "12.2"
            assert loaded.model_of("701")["livery"] == "ribbons"
            assert loaded.model_of("99999") is None

            # 2. Gares SNCF : exactitude des parts (`real` arrondi).
            assert dict(loaded.rail_stops) == ctx.RAIL_STOPS
            assert dict(loaded.rail_share) == ctx.RAIL_SHARE
            assert loaded.rail_share["garestroch"] == (0.14, 0.17)
            assert str(loaded.rail_share["garestroch"][0]) == "0.14"
            assert str(loaded.rail_share["garestroch"][1]) == "0.17"

            # 3. Clubs.
            assert loaded.clubs == tuple(sorted(ev.CLUBS))

            # 4. Settings : chaque clé présente, avec note non vide, et valeur égale au défaut.
            db_settings = {
                r["key"]: (json.loads(r["value"]), r["note"])
                for r in await pool.fetch("SELECT key, value, note FROM settings")
            }
            assert set(db_settings) == set(parameters.SETTING_SPECS)
            for key, (domain, attr, _) in parameters.SETTING_SPECS.items():
                _, note = db_settings[key]
                assert note and note.strip(), f"Note manquante pour {key}"
                assert getattr(getattr(loaded, domain), attr) == parameters.default_setting(key)
        finally:
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_valid_from_history_past_future_and_rollback(pg_url):
    """Historique `valid_from` : ligne passée active, future ignorée puis active à son heure, retour arrière."""

    async def scenario():
        pool = await _fresh_pool(pg_url)
        try:
            t_past = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)
            t_now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
            t_future = datetime(2026, 9, 1, 0, 0, tzinfo=UTC)

            await pool.execute(
                "INSERT INTO settings (key, valid_from, value, note) VALUES ($1, $2, $3::jsonb, $4)",
                "crowding.crush",
                t_past,
                "1.35",
                "Test passé",
            )
            await pool.execute(
                "INSERT INTO settings (key, valid_from, value, note) VALUES ($1, $2, $3::jsonb, $4)",
                "crowding.crush",
                t_future,
                "1.5",
                "Test futur",
            )

            # À t_now : la ligne passée s'applique, la future non.
            rows = await db.load_parameters(pool, t_now)
            p_now, warnings = parameters.build_parameters(**rows, now=t_now)
            assert warnings == {}
            assert p_now.crowding.crush == 1.35

            # À t_future : la ligne future s'applique d'elle-même.
            rows_f = await db.load_parameters(pool, t_future)
            p_future, _ = parameters.build_parameters(**rows_f, now=t_future)
            assert p_future.crowding.crush == 1.5

            # Retour en arrière : suppression des deux ajouts -> retour à la valeur initiale (1.25).
            await pool.execute(
                "DELETE FROM settings WHERE key = 'crowding.crush' AND valid_from >= $1",
                t_past,
            )
            rows_back = await db.load_parameters(pool, t_future)
            p_back, _ = parameters.build_parameters(**rows_back, now=t_future)
            assert p_back.crowding.crush == parameters.DEFAULTS.crowding.crush
        finally:
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_invalid_values_empty_tables_unknown_keys_and_warning_dedup(caplog):
    """Valeurs invalides, tables vides, clés inconnues : repli par clé et avertissement unique."""
    # Tables vides -> valeurs par défaut complètes, avertissements dédiés.
    p_empty, w_empty = parameters.build_parameters()
    assert p_empty == parameters.DEFAULTS
    assert {"table:vehicles", "table:rail_stations", "table:clubs", "table:settings"} <= set(w_empty)

    # Mélange de clés valides, clés invalides (tous les cas d'erreur) et clé inconnue.
    base_settings = [
        {"key": k, "value": dict(v) if isinstance(v, type(parameters.DEFAULTS.context.train_weights)) else list(v) if isinstance(v, tuple) else v}
        for k in parameters.SETTING_SPECS
        for v in [parameters.default_setting(k)]
    ]
    overrides = {
        "ridership.saturday": 0.88,  # valide : ne doit pas être bloqué par les erreurs voisines
        "crowding.crush": -1,  # diviseur/coeff négatif
        "crowding.default_bustram_length_m": 0,  # longueur nulle refusée
        "crowding.passengers_per_meter": 0,  # diviseur nul
        "crowding.load_levels": [0.7, 0.35],  # bornes non croissantes
        "crowding.platform_levels": [15, 40, 60],  # mauvaise longueur
        "context.after_train_min": [3, 3, 15],  # bornes non strictement croissantes
        "context.before_train_min": [10, 30, 50],  # pas décroissantes
        "events.filling": 1.2,  # part hors de [0, 1]
        "events.tram_share": -0.1,  # part hors de [0, 1]
        "events.opening": [22, 10],  # ouverture >= fermeture
        "ridership.leisure_share": float("nan"),  # NaN
        "context.rain": True,  # booléen rejeté
        "context.stay_min": "75",  # mauvais type
        "context.train_weights": {"TGV": -2},  # poids négatif
        "domaine.inconnue": 42,  # clé inconnue
    }
    rows = [r for r in base_settings if r["key"] not in overrides and r["key"] != "ridership.sunday"]
    for k, v in overrides.items():
        rows.append({"key": k, "value": v})

    # Véhicule avec longueur invalide + gare avec part hors de [0, 1] + gare valide.
    vehicles = [
        {"id": "2001", "maker": "Alstom", "name": "Citadis 401", "energy": "Électrique", "length": -5.0, "years": "2000", "livery": None},
    ]
    rail_stations = [
        {"id": "87773002", "stop_key": "garestroch", "boarding_share": 1.5, "alighting_share": 0.2},
        {"id": "87688887", "stop_key": "garesuddefrance", "boarding_share": 0.4, "alighting_share": 0.6},
    ]
    p, warnings = parameters.build_parameters(
        vehicles=vehicles,
        rail_stations=rail_stations,
        clubs=["Montpellier"],
        settings=rows,
    )

    # La clé valide passe, les invalides et l'absente (`ridership.sunday`) retombent sur le défaut.
    assert p.ridership.saturday == 0.88
    assert p.ridership.sunday == parameters.DEFAULTS.ridership.sunday
    assert p.crowding.crush == parameters.DEFAULTS.crowding.crush
    assert p.crowding.default_bustram_length_m == parameters.DEFAULTS.crowding.default_bustram_length_m
    assert p.crowding.passengers_per_meter == parameters.DEFAULTS.crowding.passengers_per_meter
    assert p.crowding.load_levels == parameters.DEFAULTS.crowding.load_levels
    assert p.crowding.platform_levels == parameters.DEFAULTS.crowding.platform_levels
    assert p.context.after_train_min == parameters.DEFAULTS.context.after_train_min
    assert p.context.before_train_min == parameters.DEFAULTS.context.before_train_min
    assert p.events.filling == parameters.DEFAULTS.events.filling
    assert p.events.tram_share == parameters.DEFAULTS.events.tram_share
    assert p.events.opening == parameters.DEFAULTS.events.opening
    assert p.ridership.leisure_share == parameters.DEFAULTS.ridership.leisure_share
    assert p.context.rain == parameters.DEFAULTS.context.rain
    assert p.context.stay_min == parameters.DEFAULTS.context.stay_min
    assert dict(p.context.train_weights) == dict(parameters.DEFAULTS.context.train_weights)
    assert p.model_of("2001")["length"] is None
    assert dict(p.rail_stops) == {"87688887": ("garesuddefrance",)}
    assert dict(p.rail_share) == {"garesuddefrance": (0.4, 0.6)}
    assert "unknown:domaine.inconnue" in warnings
    assert "settings:ridership.sunday" in warnings
    assert "settings:crowding.crush" in warnings
    assert "vehicles:2001:length" in warnings
    assert "rail_stations:87773002:garestroch" in warnings

    # Déduplication des avertissements : une seule ligne tant que l'erreur est identique.
    seen: dict[str, str] = {}
    with caplog.at_level(logging.WARNING, logger="backend.parameters"):
        parameters.log_warnings({"settings:crowding.crush": "erreur A"}, seen)
        assert len(caplog.records) == 1
        parameters.log_warnings({"settings:crowding.crush": "erreur A"}, seen)
        assert len(caplog.records) == 1  # pas répété
        parameters.log_warnings({"settings:crowding.crush": "erreur B"}, seen)
        assert len(caplog.records) == 2  # nouvelle erreur -> rejournalisé
        parameters.log_warnings({}, seen)  # résolu
        parameters.log_warnings({"settings:crowding.crush": "erreur B"}, seen)
        assert len(caplog.records) == 3  # réapparu -> rejournalisé


def test_snapshot_is_deeply_immutable():
    p = parameters.DEFAULTS
    with pytest.raises(dataclasses.FrozenInstanceError):
        p.clubs = ("Autre",)  # type: ignore[misc]
    with pytest.raises(TypeError):
        p.fleet["9999"] = p.fleet["2001"]  # type: ignore[index]
    with pytest.raises(TypeError):
        p.context.train_weights["TGV"] = 99  # type: ignore[index]
    with pytest.raises(TypeError):
        p.rail_stops["87773002"] = ()  # type: ignore[index]


def test_readme_sql_examples_execute_cleanly(pg_url):
    """Vérifie exactement les exemples SQL documentés dans docs/parametres.md."""

    async def scenario():
        pool = await _fresh_pool(pg_url)
        try:
            # 1. Ajouter un véhicule
            await pool.execute(
                """
                INSERT INTO vehicles (id, model_id, livery)
                SELECT '2131', id, 'foliage'
                FROM vehicle_models
                WHERE maker = 'CAF' AND name = 'Urbos 100X';
                """
            )
            # 2. Changer un coefficient tout de suite
            await pool.execute(
                """
                INSERT INTO settings (key, valid_from, value, note)
                VALUES ('ridership.saturday', now(), '0.82'::jsonb, 'Ajustement après comptages du samedi');
                """
            )
            # 3. Programmer un changement à une date future
            await pool.execute(
                """
                INSERT INTO settings (key, valid_from, value, note)
                VALUES ('crowding.crush', '2027-09-01 00:00:00+02', '1.3'::jsonb, 'Nouveau seuil à la rentrée');
                """
            )

            now = datetime.now(UTC) + timedelta(seconds=5)
            rows = await db.load_parameters(pool, now)
            p_now, warnings = parameters.build_parameters(**rows, now=now)
            assert warnings == {}
            assert p_now.model_of("2131") == {
                "maker": "CAF",
                "name": "Urbos 100X",
                "energy": "Électrique",
                "length": 43.7,
                "years": "2025-2026",
                "black": False,
                "livery": "foliage",
            }
            assert p_now.ridership.saturday == 0.82
            assert p_now.crowding.crush == 1.25  # futur pas encore actif

            after_sept = datetime(2027, 9, 1, 0, 0, tzinfo=PARIS)
            rows_future = await db.load_parameters(pool, after_sept)
            p_future, _ = parameters.build_parameters(**rows_future, now=after_sept)
            assert p_future.crowding.crush == 1.3

            # 4. Revenir en arrière
            await pool.execute(
                """
                DELETE FROM settings
                WHERE key = 'ridership.saturday' AND valid_from > '2000-01-01 00:00:00+00';
                """
            )
            rows_back = await db.load_parameters(pool, now)
            p_back, _ = parameters.build_parameters(**rows_back, now=now)
            assert p_back.ridership.saturday == 0.75
        finally:
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_changed_coefficients_actually_modify_calculation_results():
    """Un coefficient modifié change réellement les sorties de crowding, ridership, context et events."""
    # 1. crowding.crush modifie la charge maximale et les voyageurs laissés à quai.
    now = datetime(2027, 1, 12, 17, 45, tzinfo=PARIS).timestamp()
    route = Obj(stops=[("a", 0), ("b", 500), ("c", 1000)])
    trips = {t: Obj(line_id="1", route=route, headsign="C", block=None) for t in ("t1", "t2")}
    network = Obj(trips=trips, stop_names={"a": "Arrêt A", "b": "Arrêt B", "c": "Arrêt C"})
    pairs = [["arreta", "arretc", [[900] * 10, [0] * 10, [0] * 10, [0] * 10]]]

    from google.transit import gtfs_realtime_pb2 as pb

    updates = {}
    for tid, mins in (("t1", [-25, -23, -21]), ("t2", [-10, -8, -6])):
        u = pb.TripUpdate()
        for (sid, _), m in zip(route.stops, mins):
            u.stop_time_update.add(stop_id=sid).departure.time = int(now + m * 60)
        updates[tid] = u

    c1 = cr.Crowding(Demand(Ridership({"school_holidays": [], "trips": {"1": pairs}})))
    c1.refresh(updates, network, event_time, {"t1": 40, "t2": 10}, now, params=parameters.DEFAULTS)

    higher_crush = dataclasses.replace(
        parameters.DEFAULTS,
        crowding=dataclasses.replace(parameters.DEFAULTS.crowding, crush=2.0),
    )
    c2 = cr.Crowding(Demand(Ridership({"school_holidays": [], "trips": {"1": pairs}})))
    c2.refresh(updates, network, event_time, {"t1": 40, "t2": 10}, now, params=higher_crush)

    assert c2.snapshot.loads["t2"][0] > c1.snapshot.loads["t2"][0]
    assert c2.snapshot.left_behind < c1.snapshot.left_behind

    # 2. ridership.saturday modifie la demande un samedi (et la reconstruction des tables même jour).
    sat_now = datetime(2027, 1, 16, 17, 30, tzinfo=PARIS).timestamp()
    demand = Demand(Ridership({"school_holidays": [], "trips": {"1": pairs}}))
    demand.prepare(sat_now, params=parameters.DEFAULTS)
    vol_default = sum(demand.between("1", "arreta", "arretc", sat_now, sat_now + 600))
    sat_boost = dataclasses.replace(
        parameters.DEFAULTS,
        ridership=dataclasses.replace(parameters.DEFAULTS.ridership, saturday=1.5),
    )
    demand.prepare(sat_now, params=sat_boost)
    vol_boosted = sum(demand.between("1", "arreta", "arretc", sat_now, sat_now + 600))
    assert vol_boosted == pytest.approx(vol_default * 2)

    # 3. Seuils et coefficients météo modifient parse_weather.
    weather_raw = json.dumps(
        {
            "hourly": {
                "time": [3600],
                "temperature_2m": [31.0],
                "precipitation": [0.2],
                "wind_gusts_10m": [10.0],
            }
        }
    ).encode()
    assert ctx.parse_weather(weather_raw, params=parameters.DEFAULTS.context)[3600] == (1, None)
    strict_weather = dataclasses.replace(
        parameters.DEFAULTS.context, rain_mm=0.1, rain=1.25, heat_c=30, heat=0.8
    )
    factor, reason = ctx.parse_weather(weather_raw, params=strict_weather)[3600]
    assert factor == pytest.approx(1.25 * 0.8)
    assert reason == "Pluie, forte chaleur"

    # 4. events.filling modifie le public calculé d'un événement.
    stations = [("corum", 43.6142, 3.8818)]
    ev1 = ev.gathering("Concert", "Corum", 2000, 43.6136, 3.8822, now, now + 7200, stations)
    ev2 = ev.gathering(
        "Concert",
        "Corum",
        2000,
        43.6136,
        3.8822,
        now,
        now + 7200,
        stations,
        params=dataclasses.replace(parameters.DEFAULTS.events, filling=0.9),
    )
    assert ev2.crowd == pytest.approx(ev1.crowd * 1.5)


def test_collector_reloads_parameters_without_restart_or_external_calls(pg_url, monkeypatch):
    """Le collecteur recharge sans redémarrer ni appel externe, ne fait rien si inchangé, résiste à une panne DB."""

    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))  # 10 juin 2026 à 12:00 Paris
        hits: list[str] = []
        locks = []

        class FlakyLock(db.CollectorLock):
            def __init__(self, p):
                super().__init__(p)
                self.db_down = False

            async def verify(self, timeout: float = 3.0) -> str:
                if self.db_down:
                    return "db_down"
                return await super().verify(timeout=timeout)

        sncf_zip = make_sncf_gtfs()
        sncf_rt = make_sncf_delays_pb(delayed={"TR_LATE": 600})
        weather_json = make_weather_json(int(clock.now), temp=25.0, rain=0.2)  # < 0.3 mm par défaut
        venues_json = json.dumps(
            {
                "results": {
                    "bindings": [
                        {
                            "name": {"value": "Opéra Comédie"},
                            "at": {"value": "Point(3.8796 43.6086)"},
                            "capacity": {"value": "1200"},
                            "aliases": {"value": "Comédie"},
                        }
                    ]
                }
            }
        ).encode()
        agenda_json = json.dumps(
            {
                "results": [
                    {
                        "title_fr": "Concert d'été",
                        "location_name": "Opéra Comédie",
                        "timings": json.dumps(
                            [{"begin": "2026-06-10T20:00:00+02:00", "end": "2026-06-10T22:00:00+02:00"}]
                        ),
                    }
                ]
            }
        ).encode()
        tourism_csv = make_tourism_csv(
            [("MARCHÉ PLACE", "Comédie", "2026-06-10<->2026-06-10", "50 stands sur la place.")]
        )
        vehicle_id = {"current": "2001"}

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            hits.append(url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url == sources.TRAM_TRACKS_URL:
                return httpx.Response(200, content=make_tram_track())
            if url in (sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == sources.VEHICLES_URL:
                return httpx.Response(
                    200,
                    content=make_vehicle_pb(
                        clock.now,
                        [{"id": vehicle_id["current"], "trip_id": "T1", "route_id": "1", "ts": clock.now - 5}],
                    ),
                )
            if url == sources.TRIP_UPDATES_URL:
                return httpx.Response(
                    200,
                    content=make_trip_update_pb(
                        clock.now,
                        [
                            {
                                "trip_id": "T1",
                                "route_id": "1",
                                "stops": [
                                    {"stop_id": "s1", "dep": BASE - 120, "delay": 0},
                                    {"stop_id": "s2", "dep": BASE + 120, "delay": 0},
                                    {"stop_id": "s4", "arr": BASE + 600, "delay": 0},
                                ],
                            }
                        ],
                    ),
                )
            if url.startswith(ctx.WEATHER_URL):
                return httpx.Response(200, content=weather_json)
            if url == ctx.SNCF_GTFS_URL:
                return httpx.Response(200, content=sncf_zip)
            if url == ctx.SNCF_UPDATES_URL:
                return httpx.Response(200, content=sncf_rt)
            if url.startswith(ev.WIKIDATA_URL):
                return httpx.Response(200, content=venues_json)
            if url.startswith(ev.BUILDINGS_URL):
                return httpx.Response(200, json={"features": []})
            if url.startswith(ev.AGENDA_URL):
                return httpx.Response(200, content=agenda_json)
            if url == ev.TOURISM_URL:
                return httpx.Response(200, content=tourism_csv)
            if url.startswith(ev.SPORT_URL):
                return httpx.Response(200, json={"teams": None})
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                flaky = FlakyLock(pool)
                locks.append(flaky)
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep, lock=flaky)
                await col.wait_for_lock()
                await col.bootstrap()

                # Statut `parametres` présent dès le démarrage et planifié toutes les 5 min.
                assert (await live.statuses(r))["parametres"]["error"] is None
                sched = col.build_scheduler()
                param_task = next(t for t in sched.tasks if t.name == "parametres")
                assert param_task.next_run == pytest.approx(clock.now + PARAMETERS_PERIOD_S)

                # Charge contexte et un premier cycle temps réel.
                await col.tick_weather()
                await col.run_sncf_gtfs(force=False)
                await col.tick_sncf_delays()
                await col.tick_shows()
                await col.run_fairs(force=False)
                await col.tick_live()

                assert col.context.weather_reason(clock.now) is None
                initial_show = next(e for e in col.known_events["spectacles"] if e.title == "Concert d'été")
                initial_fair = next(e for e in col.known_events["marches"])
                initial_passages = dict(col.crowding.passages.trips)
                assert initial_passages  # état de simulation présent

                # 1. Aucun changement en base -> aucun recalcul ni appel externe.
                recomputed = []
                orig_parse_weather = ctx.parse_weather
                orig_parse_trains = ctx.parse_trains
                orig_parse_agenda = ev.parse_agenda

                def spy_weather(*a, **k):
                    recomputed.append("weather")
                    return orig_parse_weather(*a, **k)

                def spy_trains(*a, **k):
                    recomputed.append("trains")
                    return orig_parse_trains(*a, **k)

                def spy_agenda(*a, **k):
                    recomputed.append("agenda")
                    return orig_parse_agenda(*a, **k)

                monkeypatch.setattr(ctx, "parse_weather", spy_weather)
                monkeypatch.setattr(ctx, "parse_trains", spy_trains)
                monkeypatch.setattr(ev, "parse_agenda", spy_agenda)

                hits.clear()
                assert await col.run_parameters() is False
                assert hits == []
                assert recomputed == []

                # 2. Panne PostgreSQL : dernier instantané conservé, erreur signalée.
                flaky.db_down = True
                assert await col.run_parameters() is False
                assert col.params == parameters.DEFAULTS
                assert (await live.statuses(r))["parametres"]["error"] == "PostgreSQL indisponible"
                flaky.db_down = False

                # 3. Modifie parc, clubs, météo, trains, événements et crowding en SQL.
                ts_now = datetime.fromtimestamp(clock.now, UTC)
                await pool.execute(
                    """
                    INSERT INTO vehicles (id, model_id, livery)
                    SELECT '2131', id, 'foliage'
                    FROM vehicle_models
                    WHERE maker = 'CAF' AND name = 'Urbos 100X'
                    """
                )
                await pool.execute("INSERT INTO clubs (name) VALUES ('Montpellier Basket')")
                await pool.executemany(
                    "INSERT INTO settings (key, valid_from, value, note) VALUES ($1, $2, $3::jsonb, $4)",
                    [
                        ("context.rain_mm", ts_now, "0.1", "Test seuil pluie"),
                        ("context.rain", ts_now, "1.4", "Test coeff pluie"),
                        ("context.train_weights", ts_now, '{"TGV": 9, "OUIGO": 3, "INTERCITES": 2, "Car": 0.3}', "Test poids TGV"),
                        ("events.filling", ts_now, "0.9", "Test remplissage"),
                        ("events.opening", ts_now, "[9, 20]", "Test horaires marchés"),
                        ("crowding.crush", ts_now, "1.5", "Test surcharge"),
                    ],
                )

                # Exécute la tâche planifiée `parametres` à +5 min : ZÉRO appel externe !
                clock.advance(PARAMETERS_PERIOD_S)
                ran = await sched.run_due()
                assert "parametres" in ran
                assert hits == []  # aucun appel externe (ni météo, ni SNCF, ni spectacles, ni TheSportsDB)
                assert (await live.statuses(r))["parametres"]["error"] is None

                # Recalculs locaux effectués sans perdre l'état de simulation.
                assert col.context.weather_reason(clock.now) == "Pluie"
                assert col.context.weather_factor(clock.now, clock.now + 60) == pytest.approx(1.4)
                assert set(recomputed) == {"weather", "trains", "agenda"}

                updated_show = next(e for e in col.known_events["spectacles"] if e.title == "Concert d'été")
                assert updated_show.crowd == pytest.approx(initial_show.crowd * 1.5)
                updated_fair = next(e for e in col.known_events["marches"])
                assert updated_fair.start != initial_fair.start  # nouveau `events.opening` appliqué !
                assert updated_fair.start == datetime(2026, 6, 10, 9, 0, tzinfo=PARIS).timestamp()

                # Poids TGV recalculé en base en conservant le retard de 10 min sur TR_LATE !
                tr_row = await pool.fetchrow(
                    "SELECT weight, arrival FROM trains WHERE trip_id = 'TR_LATE' AND service_day = $1",
                    date(2026, 6, 10),
                )
                assert tr_row["weight"] == pytest.approx(9.0)
                assert tr_row["arrival"] == datetime(2026, 6, 10, 15, 10, tzinfo=PARIS).astimezone(UTC)

                # Nouveau club présent en mémoire sans avoir appelé TheSportsDB.
                assert "Montpellier Basket" in col.params.clubs
                # État de la simulation d'affluence conservé.
                assert col.crowding.passages.trips == initial_passages

                # Le prochain relevé des matchs interroge bien le nouveau club.
                hits.clear()
                await col.run_matches(force=True)
                assert any("Montpellier+Basket" in u or "Montpellier%20Basket" in u for u in hits)

                # Changer uniquement `clubs` ne recalcule rien et ne fait aucun appel externe.
                recomputed.clear()
                hits.clear()
                await pool.execute("DELETE FROM clubs WHERE name = 'Montpellier Basket'")
                assert await col.run_parameters() is True
                assert "Montpellier Basket" not in col.params.clubs
                assert hits == []
                assert recomputed == []

                # Erreur SQL pendant la lecture : l'instantané personnalisé (crush=1.5) est conservé.
                orig_load = db.load_parameters

                async def boom(*a, **k):
                    raise OSError("connexion coupée")

                monkeypatch.setattr(db, "load_parameters", boom)
                assert await col.run_parameters() is False
                assert col.params.crowding.crush == 1.5
                assert (await live.statuses(r))["parametres"]["error"] == "OSError"
                monkeypatch.setattr(db, "load_parameters", orig_load)

                # Modifier ridership.* met à jour le document `relief` en base sans appel externe.
                hits.clear()
                await pool.execute(
                    "INSERT INTO settings (key, valid_from, value, note) VALUES ($1, $2, $3::jsonb, $4)",
                    "ridership.leisure_share",
                    datetime.fromtimestamp(clock.now, UTC),
                    "0.2",
                    "Test part loisirs",
                )
                before_relief = await db.load_document_info(pool, "relief")
                clock.advance(5)
                assert await col.run_parameters() is True
                assert hits == []
                after_relief = await db.load_document_info(pool, "relief")
                assert after_relief is not None and before_relief is not None
                assert after_relief[2] > before_relief[2]

                # 4. Au relevé suivant, l'API web voit le nouveau véhicule 2131 sans redémarrer !
                vehicle_id["current"] = "2131"
                await col.tick_live()
                api_app = main.create_app(pool=pool, redis=r, clock=clock)
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=api_app), base_url="http://test"
                ) as api:
                    resp = await api.get("/api/vehicles")
                    assert resp.status_code == 200
                    body = resp.json()
                    assert body["conditions"]["weather"] == "Pluie"
                    assert body["vehicles"][0]["id"] == "2131"
                    assert body["vehicles"][0]["model"] == {
                        "maker": "CAF",
                        "name": "Urbos 100X",
                        "energy": "Électrique",
                        "length": 43.7,
                        "years": "2025-2026",
                        "black": False,
                        "livery": "foliage",
                    }
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_a_huge_number_falls_back_to_the_default():
    rows = [
        {"key": key, "valid_from": datetime(2026, 1, 1, tzinfo=UTC), "value": value}
        for key, value in (("events.match_min", 10**400), ("events.filling", 0.5), ("events.opening", [1, 10**400]))
    ]
    params, warnings = parameters.build_parameters(settings=rows)
    assert params.events.match_min == parameters.DEFAULTS.events.match_min
    assert params.events.opening == parameters.DEFAULTS.events.opening
    assert params.events.filling == 0.5
    assert {"settings:events.match_min", "settings:events.opening"} <= warnings.keys()


def test_a_change_is_read_once_and_survives_a_slow_job(pg_url):
    """Un changement pendant un téléchargement n'est pas écrasé par les anciens paramètres."""

    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        lock = db.CollectorLock(pool)
        asked, answer = asyncio.Event(), asyncio.Event()

        async def handler(request):
            asked.set()
            await answer.wait()
            return httpx.Response(200, content=make_weather_json(int(clock.now), temp=25.0, rain=0.2))

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep, lock=lock)
                await col.wait_for_lock()
                await col.run_parameters(recompute=False)
                sched = col.build_scheduler()
                slow = asyncio.create_task(col.tick_weather())
                await asyncio.wait_for(asked.wait(), 5)

                await pool.execute(
                    "INSERT INTO settings (key, valid_from, value) VALUES ('context.rain_mm', $1, '0.1')",
                    datetime.fromtimestamp(clock.now, UTC),
                )
                clock.advance(PARAMETERS_PERIOD_S)
                assert "parametres" in await sched.run_due()
                task = next(t for t in sched.tasks if t.name == "parametres")
                assert task.next_run == clock.now + PARAMETERS_PERIOD_S  # et non une seconde plus tard

                answer.set()
                await asyncio.wait_for(slow, 5)
                assert col.context.weather_reason(clock.now) == "Pluie"
        finally:
            await lock.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())
