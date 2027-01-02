"""Tests de la ponctualité : types de jour, agrégation, migration 005, collecteur et API."""

import asyncio
import io
import json
import logging
import os
import tempfile
import zipfile
from datetime import date, datetime, timedelta, timezone

import asyncpg
import fakeredis
import httpx
import pytest

from backend import db, main, punctuality, ridership, sources
from backend.collector import Collector
from backend.gtfs import load_network
from backend.ridership import PARIS, day_kind, load_ridership
from tests.test_collector import (
    FakeClock,
    instant_sleep,
    make_empty_tracks,
    make_tram_track,
    run_async,
)

UTC = timezone.utc

HOLIDAYS = [
    (date(2026, 12, 19), date(2027, 1, 4)),
    (date(2027, 2, 6), date(2027, 2, 22)),
    (date(2027, 4, 3), date(2027, 4, 19)),
    (date(2027, 7, 3), date(2027, 9, 2)),
    (date(2027, 10, 23), date(2027, 11, 8)),
    (date(2027, 12, 18), date(2028, 1, 3)),
]


def paris_dt(day: date, hour: int, minute: int, second: int = 0) -> datetime:
    return datetime(day.year, day.month, day.day, hour, minute, second, tzinfo=PARIS).astimezone(UTC)


@pytest.fixture(scope="module")
def pg_url():
    external = os.environ.get("TEST_DATABASE_URL")
    if external:
        if not external.split("?")[0].endswith("_test"):
            pytest.fail("TEST_DATABASE_URL doit désigner une base dont le nom finit par _test")
        yield external
        return
    import pgserver

    with tempfile.TemporaryDirectory(prefix="pgtest_punct_") as tmp:
        with pgserver.get_server(tmp) as server:
            yield server.get_uri()


async def _fresh_pool(url: str) -> asyncpg.Pool:
    pool = await db.connect(url)
    async with pool.acquire() as conn:
        await conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
    await db.migrate(pool)
    return pool


# ---------- Types de jour et calendrier ----------


def test_day_types_cover_all_ten_kinds_and_keep_holidays_in_summer(caplog):
    assert punctuality.punctuality_day_type(date(2027, 1, 12), HOLIDAYS) == "week"
    assert punctuality.punctuality_day_type(date(2027, 1, 16), HOLIDAYS) == "saturday"
    assert punctuality.punctuality_day_type(date(2027, 1, 17), HOLIDAYS) == "sunday"

    assert punctuality.punctuality_day_type(date(2027, 2, 9), HOLIDAYS) == "week_break"
    assert punctuality.punctuality_day_type(date(2027, 2, 13), HOLIDAYS) == "saturday_break"
    assert punctuality.punctuality_day_type(date(2027, 2, 14), HOLIDAYS) == "sunday_break"

    # Été = période de vacances scolaires contenant le 14 juillet.
    assert punctuality.punctuality_day_type(date(2027, 7, 15), HOLIDAYS) == "week_summer"
    assert punctuality.punctuality_day_type(date(2027, 7, 17), HOLIDAYS) == "saturday_summer"
    assert punctuality.punctuality_day_type(date(2027, 7, 18), HOLIDAYS) == "sunday_summer"

    # Un jour férié reste holiday, y compris en plein été (14 juillet, 15 août).
    assert punctuality.punctuality_day_type(date(2027, 7, 14), HOLIDAYS) == "holiday"
    assert punctuality.punctuality_day_type(date(2027, 8, 15), HOLIDAYS) == "holiday"
    assert punctuality.punctuality_day_type(date(2026, 12, 25), HOLIDAYS) == "holiday"

    # Hors calendrier embarqué : laissé de côté avec avertissement, jamais classé en silence.
    with caplog.at_level(logging.WARNING, logger="backend.punctuality"):
        assert punctuality.punctuality_day_type(date(2028, 6, 15), HOLIDAYS, warn=True) is None
        assert punctuality.punctuality_day_type(date(2026, 10, 15), HOLIDAYS, warn=True) is None
    assert "2028-06-15" in caplog.text and "2026-10-15" in caplog.text

    # day_kind et l'affluence ne sont jamais modifiés.
    assert day_kind(date(2027, 7, 15), HOLIDAYS) == "week_break"
    r = load_ridership()
    assert r.day_name(date(2027, 7, 15)) == "Vacances scolaires"
    assert punctuality.is_auto_excluded(date(2027, 5, 1))
    assert not punctuality.is_auto_excluded(date(2027, 5, 2))


def test_direction_comes_from_the_next_stop_even_on_a_loop():
    assert punctuality.legs(["A", "B", "C"]) == [(0, "B", "C"), (1, "C", "C")]
    # Boucle : le départ du terminus compte, l'arrivée au même terminus non.
    assert punctuality.legs(["G", "B", "G"]) == [(0, "B", "G"), (1, "G", "G")]
    # Deux quais du même arrêt à la suite ; course à un seul arrêt connu.
    assert punctuality.legs(["A", "A", "B"]) == [(1, "B", "B")]
    assert punctuality.legs(["A"]) == []


# ---------- Rattachement ±2 min, trams rapprochés, unicité, minuit et changement d'heure ----------


def test_matching_within_2_min_closely_spaced_and_one_per_day():
    # Départs de référence toutes les 3-4 min : 8:00 (480), 8:03 (483), 8:07 (487).
    refs = [480, 483, 487]

    # Exact match gagne toujours : 483 (dist 0) va à 483, laissant 482 (dist 2) à 480.
    m1 = punctuality.match_day_passages(refs, [(482, 30, "tA"), (483, 90, "tB")])
    assert m1 == {480: (30, "tA"), 483: (90, "tB")}

    # Égalité parfaite (485 à 2 min de 483 et de 487) : choix déterministe (le plus tôt, 483), utilisé une seule fois.
    m2 = punctuality.match_day_passages([483, 487], [(485, 45, "tC")])
    assert m2 == {483: (45, "tC")}
    m2_rev = punctuality.match_day_passages([483, 487], [(485, 45, "tC")])
    assert m2_rev == m2

    # Deux passages le même jour proches d'un même départ : un jour compte AU PLUS une fois par départ.
    m3 = punctuality.match_day_passages([480], [(479, 10, "t1"), (481, 80, "t2")])
    assert m3 == {480: (10, "t1")}

    # Écart > 2 min (483 vs 480 = 3 min) : non rattaché.
    assert punctuality.match_day_passages([480], [(483, 15, "t3")]) == {}


def test_midnight_and_dst_transitions():
    # Après minuit : jour de service 12 janv., passage à 00:15 le 13 janv. -> 1455 min (> 1440).
    d_night = date(2027, 1, 12)
    p_night = datetime(2027, 1, 13, 0, 15, 0, tzinfo=PARIS).astimezone(UTC)
    assert punctuality.planned_minute_paris(d_night, p_night) == 1455

    # Changement d'heure d'été (28 mars 2027, 02:00 CET -> 03:00 CEST) :
    # 08:15 CEST doit valoir 495 (et non 435), et un retard traversant 02:00->03:00 reste 4 min (240 s).
    spring = date(2027, 3, 28)
    p_spring = datetime(2027, 3, 28, 8, 15, 0, tzinfo=PARIS).astimezone(UTC)
    assert punctuality.planned_minute_paris(spring, p_spring) == 495

    sat_before = date(2027, 3, 27)
    p_cross = datetime(2027, 3, 28, 1, 58, 0, tzinfo=PARIS).astimezone(UTC)
    e_cross = datetime(2027, 3, 28, 3, 2, 0, tzinfo=PARIS).astimezone(UTC)
    assert round((e_cross - p_cross).total_seconds()) == 240
    assert punctuality.planned_minute_paris(sat_before, p_cross) == 1440 + 118

    # Changement d'heure d'hiver (31 oct. 2027, 03:00 CEST -> 02:00 CET) :
    # 08:15 CET doit valoir 495 (et non 555), et un retard traversant le recul reste 4 min (240 s).
    autumn = date(2027, 10, 31)
    p_autumn = datetime(2027, 10, 31, 8, 15, 0, tzinfo=PARIS).astimezone(UTC)
    assert punctuality.planned_minute_paris(autumn, p_autumn) == 495

    p_back = datetime(2027, 10, 31, 2, 58, 0, fold=0, tzinfo=PARIS).astimezone(UTC)
    e_back = datetime(2027, 10, 31, 2, 2, 0, fold=1, tzinfo=PARIS).astimezone(UTC)
    assert round((e_back - p_back).total_seconds()) == 240


def test_thresholds_2_vs_3_days_and_outliers():
    # 2 jours : typical/early/late doivent être None ; 3 jours : calculés.
    d1, d2, d3 = date(2027, 1, 11), date(2027, 1, 12), date(2027, 1, 13)
    def trip(day, trip_id, delay_min):
        at = paris_dt(day, 8, 0)
        end = paris_dt(day, 8, 10)
        return [(day, trip_id, "st1", at, at + timedelta(minutes=delay_min), False),
                (day, trip_id, "st2", end, end, False)]

    # Écart aberrant (> 30 min) : ignoré, donc ne compte pas comme 3e jour.
    rows_two = trip(d1, "t1", 1) + trip(d2, "t2", 3) + trip(d3, "t3", 35)
    res2 = punctuality.compute_day_type_delays("week", "1", rows_two)
    assert len(res2) == 1
    assert res2[0][:6] == ("st1", "1", "st2", "st2", "week", 480)
    assert res2[0][8:12] == (None, None, None, 2)

    # Ajoute un 3e jour valide (delay = +120 s) : passe le seuil des 3 jours.
    rows_three = rows_two[:4] + trip(d3, "t3", 2)
    res3 = punctuality.compute_day_type_delays("week", "1", rows_three)
    assert len(res3) == 1
    typical, early, late, count = res3[0][8:12]
    assert count == 3
    assert typical == 120
    assert early <= typical <= late


# ---------- Migration 005, filtrage SQL, élagage de partitions, collecteur et API ----------


def test_migration_005_constraints(pg_url):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        try:
            d = date(2027, 1, 12)
            # Jour valide < 3 avec NULL stats
            await pool.execute(
                """
                INSERT INTO typical_delays
                VALUES ('st1', '1', 'st2', 'st2', 'week', 480, ARRAY[60, 120], ARRAY[$1::date, $2::date], NULL, NULL, NULL, 2)
                """,
                d,
                d + timedelta(days=1),
            )
            # Type de jour invalide
            with pytest.raises(asyncpg.CheckViolationError):
                await pool.execute(
                    """
                    INSERT INTO typical_delays
                    VALUES ('st1', '1', 'st2', 'st2', 'invalide', 480, ARRAY[60], ARRAY[$1::date], NULL, NULL, NULL, 1)
                    """,
                    d,
                )
            # Longueurs delays != observed_on
            with pytest.raises(asyncpg.CheckViolationError):
                await pool.execute(
                    """
                    INSERT INTO typical_delays
                    VALUES ('st1', '1', 'st2', 'st2', 'week', 485, ARRAY[60, 90], ARRAY[$1::date], NULL, NULL, NULL, 2)
                    """,
                    d,
                )
            # Médiane non nulle pour < 3 jours interdite
            with pytest.raises(asyncpg.CheckViolationError):
                await pool.execute(
                    """
                    INSERT INTO typical_delays
                    VALUES ('st1', '1', 'st2', 'st2', 'week', 490, ARRAY[60, 90], ARRAY[$1::date, $2::date], 75, 60, 90, 2)
                    """,
                    d,
                    d + timedelta(days=1),
                )
            # excluded_days : reason NOT NULL
            await pool.execute("INSERT INTO excluded_days (day, reason) VALUES ($1, 'Grève')", d)
            with pytest.raises(asyncpg.NotNullViolationError):
                await pool.execute("INSERT INTO excluded_days (day, reason) VALUES ($1, NULL)", d + timedelta(days=1))
        finally:
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def _make_tram_gtfs(service_day: date) -> bytes:
    wanted = service_day.strftime("%Y%m%d")
    files = {
        "routes": (
            "route_id,route_short_name,route_long_name,route_type,route_color,route_text_color\n"
            "1,1,Mosson - Odysseum,0,005CA9,FFFFFF\n"
            "4,4,Circulaire,0,4B2A0E,FFFFFF\n"
            "6,6,Bus 6,3,E94190,FFFFFF\n"
        ),
        "trips": (
            "route_id,service_id,trip_id,trip_headsign,direction_id,block_id\n"
            "1,S1,T1,Gare Sud France,0,B1\n"
            "1,S1,T1B,Gare Sud France,0,B2\n"
            "4,S1,T4A,Garcia Lorca A,0,B4\n"
            "6,S1,T6,Hopital,0,B6\n"
        ),
        "stops": (
            "stop_id,stop_name,stop_lat,stop_lon\n"
            "s1,Corum,43.6135,3.8820\n"
            "s2,Gare Sud de France,43.5950,3.9240\n"
            "g_dep,Garcia Lorca,43.5905,3.8906\n"
            "g_arr,Garcia Lorca,43.5906,3.8907\n"
            "obs,Observatoire,43.6063,3.8768\n"
        ),
        "stop_times": (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            "T1,08:00:00,08:00:00,s1,1\n"
            "T1,08:15:00,08:15:00,s2,2\n"
            "T1B,08:20:00,08:20:00,s1,1\n"
            "T1B,08:35:00,08:35:00,s2,2\n"
            "T4A,09:00:00,09:00:00,g_dep,1\n"
            "T4A,09:10:00,09:10:00,obs,2\n"
            "T4A,09:30:00,09:30:00,g_arr,3\n"
            "T6,08:05:00,08:05:00,s1,1\n"
            "T6,08:20:00,08:20:00,s2,2\n"
        ),
        "calendar_dates": f"service_id,date,exception_type\nS1,{wanted},1\n",
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        for name, content in files.items():
            archive.writestr(f"{name}.txt", content)
    return buf.getvalue()


def test_collector_punctuality_30_days_filtering_terminus_failure_and_api(pg_url):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        # Jour courant : mercredi 19 mai 2027 à 05:15 Paris (type = week).
        today = date(2027, 5, 19)
        clock = FakeClock(datetime(2027, 5, 19, 5, 15, tzinfo=PARIS).timestamp())
        mono = FakeClock(1000.0)
        gtfs = _make_tram_gtfs(today)

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=gtfs)
            if url == sources.TRAM_TRACKS_URL:
                return httpx.Response(200, content=make_tram_track())
            if url in (sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            return httpx.Response(404)

        col_lock = None
        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as ext:
                col = Collector(pool, r, ext, clock=clock, sleep=instant_sleep)
                col_lock = col.lock
                await col.wait_for_lock()
                assert await col.bootstrap() is True

                # Vérifie que la tâche quotidienne ponctualite est planifiée à 5 h 10 Paris.
                sched = col.build_scheduler()
                task = next(t for t in sched.tasks if t.name == "ponctualite")
                nxt = datetime.fromtimestamp(task.next_run, PARIS)
                assert (nxt.hour, nxt.minute) == (5, 10)

                # Prépare 35 jours de semaine scolaire (en remontant depuis le 2 mars 2027)
                # + 1 jour exclu + 1er mai 2027 + jour courant en cours + vacances d'hiver.
                holidays = col.ridership.holidays
                week_days = []
                cursor = today - timedelta(days=1)
                while len(week_days) < 35:
                    if punctuality.punctuality_day_type(cursor, holidays) == "week":
                        week_days.append(cursor)
                    cursor -= timedelta(days=1)
                # Aussi des jours en janvier/février/mars + décembre (vacances) pour tester l'élagage de partitions.
                excluded_day = week_days[2]
                await pool.execute(
                    "INSERT INTO excluded_days (day, reason) VALUES ($1, 'Grève test')",
                    excluded_day,
                )
                break_days = [date(2027, 2, 8), date(2027, 2, 9)]  # 2 jours (< 3)
                may_day = date(2027, 5, 1)  # 1er mai : exclu d'office même s'il a des passages
                # Jour courant (en cours) : ne doit jamais entrer dans les jours terminés.
                all_days = week_days + break_days + [may_day, today]
                for d in all_days:
                    await db.ensure_partitions(pool, d)

                trips_rows = []
                passages_rows = []
                for idx, d in enumerate(week_days):
                    # Course normale ligne 1 (Corum -> Gare Sud de France)
                    delay_s = 60 + idx * 5
                    p0 = paris_dt(d, 8, 0)
                    p1 = paris_dt(d, 8, 15)
                    trips_rows.append((d, f"W1_{idx}", "1", "Gare Sud France", None, p0, False))
                    passages_rows.append((d, f"W1_{idx}", "s1", p0, p0 + timedelta(seconds=delay_s), False))
                    # Terminus s2 : ne doit PAS apparaître comme départ !
                    passages_rows.append((d, f"W1_{idx}", "s2", p1, p1 + timedelta(seconds=delay_s), False))

                    # Course annulée -> écartée
                    trips_rows.append((d, f"WC_{idx}", "1", "Gare Sud France", None, p0, True))
                    passages_rows.append((d, f"WC_{idx}", "s1", paris_dt(d, 8, 5), paris_dt(d, 8, 10), False))
                    passages_rows.append((d, f"WC_{idx}", "s2", paris_dt(d, 8, 20), paris_dt(d, 8, 25), False))

                    # Arrêt skipped + planned_at NULL -> écartés
                    trips_rows.append((d, f"WS_{idx}", "1", "Gare Sud France", None, p0, False))
                    passages_rows.append((d, f"WS_{idx}", "s1", paris_dt(d, 8, 10), paris_dt(d, 8, 12), True))
                    passages_rows.append((d, f"WS_{idx}", "s2", paris_dt(d, 8, 25), paris_dt(d, 8, 27), False))

                    trips_rows.append((d, f"WN_{idx}", "1", "Gare Sud France", None, p0, False))
                    passages_rows.append((d, f"WN_{idx}", "s1", None, paris_dt(d, 8, 12), False))
                    passages_rows.append((d, f"WN_{idx}", "s2", paris_dt(d, 8, 27), paris_dt(d, 8, 29), False))

                    # Bus ligne 6 : compté comme un tram
                    trips_rows.append((d, f"WB_{idx}", "6", "Hopital", None, p0, False))
                    passages_rows.append((d, f"WB_{idx}", "s1", paris_dt(d, 8, 5), paris_dt(d, 8, 6), False))
                    passages_rows.append((d, f"WB_{idx}", "s2", paris_dt(d, 8, 20), paris_dt(d, 8, 21), False))

                    # Ligne 4 circulaire : départ Garcia Lorca (g_dep) -> Observatoire -> retour Garcia Lorca (g_arr)
                    trips_rows.append((d, f"W4_{idx}", "4", "Garcia Lorca A", None, p0, False))
                    passages_rows.append((d, f"W4_{idx}", "g_dep", paris_dt(d, 9, 0), paris_dt(d, 9, 1), False))
                    passages_rows.append((d, f"W4_{idx}", "obs", paris_dt(d, 9, 10), paris_dt(d, 9, 11), False))
                    passages_rows.append((d, f"W4_{idx}", "g_arr", paris_dt(d, 9, 30), paris_dt(d, 9, 31), False))

                # 2 jours de vacances (< 3)
                for idx, d in enumerate(break_days):
                    p0, p1 = paris_dt(d, 8, 0), paris_dt(d, 8, 15)
                    trips_rows.append((d, f"BR_{idx}", "1", "Gare Sud France", None, p0, False))
                    passages_rows.append((d, f"BR_{idx}", "s1", p0, p0 + timedelta(seconds=90), False))
                    passages_rows.append((d, f"BR_{idx}", "s2", p1, p1 + timedelta(seconds=90), False))

                # 1er mai 2027 : même avec des passages, exclu d'office du type holiday.
                p_may, p_may_end = paris_dt(may_day, 8, 0), paris_dt(may_day, 8, 15)
                trips_rows.append((may_day, "MAY_1", "1", "Gare Sud France", None, p_may, False))
                passages_rows.append((may_day, "MAY_1", "s1", p_may, p_may + timedelta(seconds=60), False))
                passages_rows.append((may_day, "MAY_1", "s2", p_may_end, p_may_end + timedelta(seconds=60), False))

                # Jour courant : ne doit PAS compter dans les jours terminés.
                p_today, p_today_end = paris_dt(today, 8, 0), paris_dt(today, 8, 15)
                trips_rows.append((today, "TODAY_1", "1", "Gare Sud France", None, p_today, False))
                passages_rows.append((today, "TODAY_1", "s1", p_today, p_today + timedelta(seconds=600), False))
                passages_rows.append((today, "TODAY_1", "s2", p_today_end, p_today_end + timedelta(seconds=600), False))

                await db.save_trips(pool, trips_rows)
                await db.save_passages(pool, passages_rows)

                # Vérifie l'élagage de partitions PostgreSQL sur la requête de lecture des passages.
                plan_rows = await pool.fetch(
                    """
                    EXPLAIN SELECT p.service_day
                    FROM passages p
                    WHERE p.service_day = ANY($1::date[])
                      AND p.service_day >= $2
                      AND p.service_day <= $3
                    """,
                    break_days,
                    min(break_days),
                    max(break_days),
                )
                plan_text = "\n".join(row[0] for row in plan_rows)
                assert "passages_2027_02" in plan_text
                assert "passages_2027_03" not in plan_text

                # Au démarrage : table vide -> calcule et enregistre job_runs.
                assert await col.maybe_run_punctuality_at_startup() is True
                assert (
                    await pool.fetchval(
                        "SELECT count(*) FROM job_runs WHERE job = 'ponctualite' AND ok = true"
                    )
                    == 1
                )
                # Deuxième appel le même jour de service : déjà à jour -> ne relance pas.
                assert await col.maybe_run_punctuality_at_startup() is False

                # Vérifie les 30 derniers jours de semaine (hors excluded_day et hors today).
                row_s1 = await pool.fetchrow(
                    """
                    SELECT * FROM typical_delays
                    WHERE station = 's1' AND line_id = '1' AND day_type = 'week' AND planned_minute = 480
                    """
                )
                assert row_s1 is not None
                assert (row_s1["next_station"], row_s1["terminus"]) == ("s2", "s2")
                assert row_s1["days"] == 30
                assert excluded_day not in row_s1["observed_on"]
                assert today not in row_s1["observed_on"]

                # Le bus compte aussi ; aucun terminus s2, aucun retour circulaire 09:30 à Garcia Lorca.
                assert [tuple(r) for r in await pool.fetch(
                    "SELECT station, planned_minute, typical, days FROM typical_delays WHERE line_id = '6'"
                )] == [("s1", 485, 60, 30)]
                assert await pool.fetchval("SELECT count(*) FROM typical_delays WHERE station = 's2'") == 0
                g_station = next(s.id for s in col.network.stations.values() if s.name == "Garcia Lorca")
                l4_rows = await pool.fetch(
                    "SELECT next_station, terminus, planned_minute FROM typical_delays WHERE station = $1 AND line_id = '4'",
                    g_station,
                )
                assert [tuple(r) for r in l4_rows] == [("obs", g_station, 540)]

                # 1er mai exclu d'office : aucune ligne holiday générée à partir du 1er mai.
                assert await pool.fetchval("SELECT count(*) FROM typical_delays WHERE day_type = 'holiday'") == 0

                # Seuil 2 jours en week_break : typical/early/late sont NULL.
                row_br = await pool.fetchrow(
                    "SELECT days, typical, early, late FROM typical_delays WHERE station = 's1' AND day_type = 'week_break'"
                )
                assert (row_br["days"], row_br["typical"], row_br["early"], row_br["late"]) == (
                    2,
                    None,
                    None,
                    None,
                )

                # Panne lors d'une exécution ultérieure : ne vide pas typical_delays et journalise l'échec.
                before_count = await pool.fetchval("SELECT count(*) FROM typical_delays")
                orig_load = db.load_line_passages
                try:
                    async def boom(*args, **kwargs):
                        raise OSError("panne simulée")

                    db.load_line_passages = boom
                    await col.run_punctuality()
                finally:
                    db.load_line_passages = orig_load

                assert await pool.fetchval("SELECT count(*) FROM typical_delays") == before_count
                assert (
                    await pool.fetchval(
                        "SELECT count(*) FROM job_runs WHERE job = 'ponctualite' AND ok = false"
                    )
                    == 1
                )

                # Heures prévues absentes du flux : complétées depuis le GTFS, sauf pour une course jamais suivie.
                day, older = today - timedelta(days=1), today - timedelta(days=20)
                known, copied = paris_dt(day, 8, 20), paris_dt(day, 8, 5)
                await db.save_trips(pool, [
                    (day, "T1B", "1", "Gare Sud France", None, None, False),
                    (day, "T6", "6", "Hopital", None, None, False),
                    (older, "T1", "1", "Gare Sud France", None, None, False),
                ])
                await db.save_passages(pool, [
                    (day, "T1B", "s1", None, known + timedelta(seconds=45), False),
                    (day, "T6", "s1", None, copied, False),
                    (older, "T1", "s1", None, paris_dt(older, 8, 1), False),
                ])
                # Rattrapage interrompu : hier est déjà complet, un jour plus ancien ne l'est pas encore.
                await pool.execute("UPDATE passages SET planned_at = $2 WHERE service_day = $1 AND trip_id = 'T1B'", day, known)
                for _ in range(2):  # relancer ne change rien
                    await col._fill_planned(today)
                    assert {r["trip_id"]: r["planned_at"] for r in await pool.fetch(
                        "SELECT trip_id, planned_at FROM passages WHERE service_day = $1 AND trip_id IN ('T1B', 'T6')", day
                    )} == {"T1B": known, "T6": None}
                    assert await pool.fetchval(
                        "SELECT planned_at FROM passages WHERE service_day = $1 AND trip_id = 'T1' AND stop_id = 's1'", older
                    ) == paris_dt(older, 8, 0)
                await col.lock.release()

            # ---------- API GET /api/punctuality/{station_id} ----------
            api_app = main.create_app(pool=pool, redis=r, clock=clock, monotonic=mono)
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=api_app), base_url="http://test"
            ) as client:
                # Arrêt inconnu -> 404.
                assert (await client.get("/api/punctuality/INCONNU")).status_code == 404

                resp = await client.get("/api/punctuality/s1")
                assert resp.status_code == 200
                etag = resp.headers["etag"]
                assert etag.startswith('W/"')
                data = resp.json()
                assert data["station"] == "s1"
                assert data["today"] == "week"
                assert data["today_label"] == "Semaine scolaire"

                # En week (jour courant) : 08:00 a 30 jours + 08:20 prévu aujourd'hui sans historique (days=0) !
                week_series = data["types"]["week"]
                assert [s["line"] for s in week_series] == ["1", "6"]
                deps_week = week_series[0]["departures"]
                assert deps_week[0][0] == 480 and deps_week[0][1] == 30 and len(deps_week[0]) == 8
                assert deps_week[1] == [500, 0, 0]  # 08:20 prévu sans historique : pas de médiane

                # En week_break (2 jours observés) : sans résumé en base, l'API le calcule.
                [dep_break] = data["types"]["week_break"][0]["departures"]
                assert dep_break[:3] == [480, 2, 0] and len(dep_break) == 8
                assert dep_break[4] <= dep_break[3] <= dep_break[5] and len(dep_break[6]) == 2

                # ETag / 304.
                not_mod = await client.get("/api/punctuality/s1", headers={"If-None-Match": etag})
                assert not_mod.status_code == 304

            # Panne base sans cache -> 503.
            class BrokenPool:
                def acquire(self):
                    raise OSError("base en panne")

            down_app = main.create_app(pool=BrokenPool(), redis=r, clock=clock, monotonic=mono)
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=down_app), base_url="http://test"
            ) as client:
                assert (await client.get("/api/punctuality/s1")).status_code == 503
        finally:
            if col_lock is not None:
                await col_lock.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_a_nearly_empty_day_does_not_erase_departures():
    """Collecteur en panne le dernier jour : les départs des jours précédents restent."""
    days = [date(2027, 1, 11) + timedelta(days=i) for i in range(4)]
    passages = []
    for i, day in enumerate(days):
        for minute in (480, 484, 488) if i < 3 else (484,):
            at = paris_dt(day, minute // 60, minute % 60)
            passages.append((day, f"{i}-{minute}", "S", at, at + timedelta(seconds=60), False))
            passages.append((day, f"{i}-{minute}", "T", at + timedelta(minutes=9), None, False))
    rows = punctuality.compute_day_type_delays("week", "1", passages)
    assert [(r[5], r[11]) for r in rows] == [(480, 3), (484, 4), (488, 3)]


def test_reference_departures_forget_an_old_timetable_and_never_double():
    days = [date(2027, 1, 4) + timedelta(days=i) for i in range(5)] + [date(2027, 1, 11 + i) for i in range(3)]
    passages = []
    for i, day in enumerate(days):
        for minute in (480, 500) if i < 3 else (481,):
            at = paris_dt(day, minute // 60, minute % 60)
            passages.append((day, f"{i}-{minute}", "S", at, at, False))
            passages.append((day, f"{i}-{minute}", "T", at + timedelta(minutes=9), None, False))
    rows = punctuality.compute_day_type_delays("week", "1", passages)
    assert [(r[5], r[11]) for r in rows] == [(481, 8)]


def test_today_follows_the_published_timetable():
    """Horaire décalé de 2 min : un seul départ, à l'heure d'aujourd'hui, avec son historique."""
    row = {"day_type": "week", "line_id": "1", "next_station": "N", "terminus": "ancien", "typical": 60, "early": 0, "late": 120,
           "days": 3, "delays": [0, 60, 120], "observed_on": [date(2027, 1, d) for d in (11, 12, 13)]}
    rows = [{**row, "planned_minute": 480}, {**row, "planned_minute": 600}]
    out = punctuality.build_station_payload(
        "S", rows, date(2027, 1, 14), [(date(2026, 12, 19), date(2027, 1, 4)), (date(2027, 2, 6), date(2027, 2, 22))],
        today_schedule=[["1", "N", [[482, "T"], [490, "T"], [495, "U"]], None]],
    )
    [series] = out["types"]["week"]
    assert (series["next"], series["termini"]) == ("N", ["T", "U"])
    assert series["departures"] == [[482, 3, 0, 60, 0, 120, [0, 60, 120], [0, 1, 2]], [490, 0, 0], [495, 0, 1]]


def test_embedded_calendar_knows_the_ascension_bridge():
    holidays = load_ridership().holidays
    assert punctuality.punctuality_day_type(date(2027, 5, 6), holidays) == "holiday"
    assert punctuality.punctuality_day_type(date(2027, 5, 7), holidays) == "week_break"
    assert punctuality.punctuality_day_type(date(2027, 5, 10), holidays) == "week"


def test_loop_directions_stay_apart_and_termini_of_a_same_way_come_together():
    days = [date(2027, 1, 11 + i) for i in range(3)]
    passages = []
    for day in days:
        for trip_id, start, stops in (
            ("a", 480, "GXYG"),  # la boucle, dans un sens
            ("b", 480, "GYXG"),  # et dans l'autre, à la même minute et avec le même terminus
            ("c", 490, "GXY"),  # course plus courte, même sens que « a »
        ):
            for i, stop in enumerate(stops):
                at = paris_dt(day, 8, 0) + timedelta(minutes=start - 480 + 5 * i)
                passages.append((day, trip_id, stop, at, at + timedelta(seconds=60), False))
    rows = punctuality.compute_day_type_delays("week", "4", passages)
    assert [(r[2], r[3], r[5], r[11]) for r in rows if r[0] == "G"] == [
        ("X", "G", 480, 3), ("X", "Y", 490, 3), ("Y", "G", 480, 3),
    ]


def test_a_missing_passage_does_not_invent_a_direction():
    passages = []
    for i in range(12):
        day = date(2027, 1, 11 + i)
        for j, stop in enumerate("ABC"):
            at = paris_dt(day, 8, 5 * j)
            if not (i == 4 and stop == "B"):
                passages.append((day, "t", stop, at, at, False))
    rows = punctuality.compute_day_type_delays("week", "1", passages)
    assert [(r[0], r[2], r[11]) for r in rows] == [("A", "B", 11), ("B", "C", 11)]


def test_a_trip_lost_on_the_way_does_not_invent_a_terminus():
    day = date(2027, 1, 11)
    passages = []
    for n in range(50):
        for j, stop in enumerate("ABCD" if n < 49 else "AB"):
            at = paris_dt(day, 8, 0) + timedelta(minutes=10 * n + 2 * j)
            passages.append((day, f"t{n:02}", stop, at, at, False))
    rows = [r for r in punctuality.compute_day_type_delays("week", "1", passages) if r[0] == "A"]
    assert [r[3] for r in rows] == ["D"] * 49 + [None]


def test_loop_way_survives_the_new_headsigns():
    assert [punctuality.loop_way(h, d) for h, d in (
        ("Garcia Lorca A", "0"), ("Garcia Lorca B", "1"), ("Garcia Lorca", "0"), ("Garcia Lorca", "1"), (None, None),
    )] == ["A", "B", "A", "B", None]

    day = date(2027, 1, 12)
    gtfs = _make_tram_gtfs(day)
    schedule = punctuality.tram_schedule(gtfs, load_network(gtfs), day)["stations"]
    [[_, following, _, way]] = next(s for s in schedule.values() if s[0][0] == "4")
    assert (following, way) == ("obs", "A")
    assert schedule["s1"][0][3] is None  # la ligne 1 n'est pas une boucle

    history = [{"day_type": t, "line_id": "4", "next_station": "obs", "terminus": "g", "planned_minute": 540, "days": 1,
                "typical": None, "early": None, "late": None, "delays": [60], "observed_on": [day]}
               for t in ("week", "sunday")]
    holidays = [(date(2026, 12, 19), date(2027, 1, 4)), (date(2027, 2, 6), date(2027, 2, 22))]
    out = punctuality.build_station_payload(
        "g", history, day, holidays, today_schedule=[["4", "obs", [[540, "g"]], "A"]]
    )
    assert [out["types"][t][0]["loop"] for t in ("week", "sunday")] == ["A", "A"]


def test_the_advice_never_comes_after_a_tram_on_time():
    """Tram prévu à 16:28:39 : affiché 16:28, comme sur une horloge, et le conseil n'est pas 16:29."""
    passages = []
    for i in range(10):
        day = date(2027, 1, 11 + i)
        at = paris_dt(day, 16, 28, 39)
        passages.append((day, "t", "A", at, at, False))
        passages.append((day, "t", "B", at + timedelta(minutes=2), None, False))
    [row] = punctuality.compute_day_type_delays("week", "2", passages)
    assert row[5] == 16 * 60 + 28
    assert row[8:11] == (39, 39, 39)  # passe 39 s après la minute affichée


def test_two_platforms_of_one_stop_make_a_single_departure():
    # Charles de Gaulle, ligne 15 : le bus dessert deux quais du même arrêt, puis repart une seule fois.
    assert punctuality.legs(["a", "b", "b", "c", "c"]) == [(0, "b", "c"), (2, "c", "c")]
    assert punctuality.legs(["a"]) == []
    day = date(2027, 1, 11)
    passages = [
        (day, "T", station, paris_dt(day, 21, minute), paris_dt(day, 21, minute) + timedelta(seconds=40), False)
        for station, minute in (("b", 39), ("b", 40), ("c", 42))
    ]
    rows = punctuality.compute_day_type_delays("week", "15", passages)
    assert [(r[0], r[5], r[6]) for r in rows] == [("b", 1300, [40])]
