import asyncio
import json
import os
import sys
import tempfile
from datetime import datetime, timezone

import fakeredis
import httpx
import pytest

from backend import db, live, main, sources
from backend.collector import Collector
from backend.ridership import PARIS
from tests.test_collector import (
    BASE,
    FakeClock,
    instant_sleep,
    make_alert_pb,
    make_empty_tracks,
    make_gtfs,
    make_tram_track,
    make_trip_update_pb,
    make_vehicle_pb,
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

    with tempfile.TemporaryDirectory(prefix="pgtest_api_") as tmp:
        with pgserver.get_server(tmp) as server:
            yield server.get_uri()


async def _fresh_pool(url: str):
    pool = await db.connect(url)
    async with pool.acquire() as conn:
        await conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
    await db.migrate(pool)
    return pool


def test_api_all_routes_with_data_and_format_matches_legacy(pg_url, tmp_path):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        mono = FakeClock(100.0)

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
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
                        [{"id": "2001", "trip_id": "T1", "route_id": "1", "ts": clock.now - 5}],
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
                                    {"stop_id": "s1", "dep": BASE - 20, "delay": 0},
                                    {"stop_id": "s2", "dep": BASE + 15, "delay": 60},
                                    {"stop_id": "s4", "arr": BASE + 600, "delay": 60},
                                ],
                            },
                            {
                                "trip_id": "T2",
                                "route_id": "6",
                                "stops": [
                                    {"stop_id": "s3", "dep": BASE + 300, "delay": 0},
                                    {"stop_id": "s4", "arr": BASE + 900, "delay": 0},
                                ],
                            },
                        ],
                    ),
                )
            if url == sources.ALERTS_URL:
                return httpx.Response(
                    200,
                    content=make_alert_pb(
                        clock.now,
                        [{"id": "A1", "text": "Perturbation", "lines": ["1"], "end": BASE + 3600}],
                    ),
                )
            return httpx.Response(404)

        col_lock = None
        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as ext:
                col = Collector(pool, r, ext, clock=clock, sleep=instant_sleep)
                col_lock = col.lock
                await col.wait_for_lock()
                await col.bootstrap()
                await col.tick_live()
                await col.tick_alerts()
                await col.lock.release()

            # Simule aussi une erreur contenant une URL pour vérifier le filtrage dans /api/status.
            await live.set_status(
                r,
                "meteo",
                False,
                clock.now - 10,
                error="Error connecting to postgresql://user:secret@host/db\nTraceback...",
            )
            await live.put(r, live.PAUSE_KEY, clock.now + 90, ttl=90)

            api_app = main.create_app(pool=pool, redis=r, clock=clock, monotonic=mono)
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=api_app), base_url="http://test"
            ) as client:
                assert (await client.get("/api/health")).json() == {"ok": True}

                net = await client.get("/api/network")
                assert net.status_code == 200
                assert set(net.json()) == {"lines", "stops"}

                rel = await client.get("/api/relief")
                assert rel.status_code == 200
                assert set(rel.json()) == {"date", "day", "bands", "sections", "stops"}

                tt = await client.get("/api/timetable")
                assert tt.status_code == 200
                assert set(tt.json()) == {"date", "stations", "patterns", "trips"}

                # Cache 60 s des documents : même si on supprime le document en base, le cache répond.
                await pool.execute("DELETE FROM documents WHERE name = 'network'")
                assert (await client.get("/api/network")).status_code == 200
                mono.advance(61)
                assert (await client.get("/api/network")).status_code == 503

                # /api/vehicles : format exact identique à l'ancien + `now` calculé à la réponse.
                clock.advance(10)
                veh_resp = await client.get("/api/vehicles")
                assert veh_resp.status_code == 200
                veh_data = veh_resp.json()
                assert set(veh_data) == {"time", "now", "vehicles", "events", "conditions"}
                assert veh_data["now"] == clock.now
                assert set(veh_data["conditions"]) == {"day", "season", "weather"}
                assert len(veh_data["vehicles"]) == 1
                assert set(veh_data["vehicles"][0]) == {
                    "id",
                    "model",
                    "line",
                    "trip",
                    "headsign",
                    "lat",
                    "lon",
                    "bearing",
                    "delay",
                    "time",
                    "motion",
                    "crowding",
                    "why",
                }

                # /api/stops/{id}/departures : format exact + filtre les départs déjà passés.
                dep_resp = await client.get("/api/stops/s2/departures")
                assert dep_resp.status_code == 200
                dep_data = dep_resp.json()
                assert set(dep_data) == {"departures", "platforms", "events"}
                assert len(dep_data["departures"]) == 2
                assert set(dep_data["departures"][0]) == {
                    "line",
                    "trip",
                    "headsign",
                    "terminus",
                    "way",
                    "via",
                    "stop",
                    "time",
                    "delay",
                    "planned",
                    "crowding",
                    "length",
                }
                # Avance après BASE + 15 : T1 à s2 est passé et écarté, T2 reste.
                clock.advance(20)
                dep_after = (await client.get("/api/stops/s2/departures")).json()
                assert [d["trip"] for d in dep_after["departures"]] == ["T2"]

                # Arrêt inconnu -> 404.
                assert (await client.get("/api/stops/INCONNU/departures")).status_code == 404

                # /api/trips/{id} : connu -> 200, inconnu -> 404.
                trip_resp = await client.get("/api/trips/T1")
                assert trip_resp.status_code == 200
                assert set(trip_resp.json()) == {"stops", "accuracy"}
                assert trip_resp.json()["accuracy"] == []
                assert (await client.get("/api/trips/INCONNU")).status_code == 404

                # /api/alerts : 200.
                alerts_resp = await client.get("/api/alerts")
                assert alerts_resp.status_code == 200
                assert set(alerts_resp.json()) == {"alerts"}
                assert len(alerts_resp.json()["alerts"]) == 1

                # /api/status : âge des tâches, pause TaM, âge du direct, aucune URL ni trace.
                status_resp = await client.get("/api/status")
                assert status_resp.status_code == 200
                st = status_resp.json()
                assert set(st) == {"jobs", "tam_pause", "live_age_s"}
                assert "tam-live" in st["jobs"]
                assert st["jobs"]["tam-live"]["age_s"] == pytest.approx(30.0)
                assert st["tam_pause"] is not None
                assert st["tam_pause"]["remaining_s"] == pytest.approx(60.0)
                assert st["live_age_s"] == pytest.approx(30.0)
                raw_status = status_resp.text
                assert "secret" not in raw_status
                assert "postgresql://" not in raw_status
                assert "Traceback" not in raw_status
        finally:
            if col_lock is not None:
                await col_lock.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_api_without_data_returns_503_or_404(pg_url):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        try:
            api_app = main.create_app(pool=pool, redis=r)
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=api_app), base_url="http://test"
            ) as client:
                assert (await client.get("/api/health")).status_code == 200
                for path in (
                    "/api/network",
                    "/api/relief",
                    "/api/timetable",
                    "/api/vehicles",
                    "/api/stops/s2/departures",
                    "/api/trips/T1",
                    "/api/alerts",
                ):
                    assert (await client.get(path)).status_code == 503
                # /api/status répond 200 avec Redis vide (live_age_s = None).
                st = await client.get("/api/status")
                assert st.status_code == 200
                assert st.json()["live_age_s"] is None

                # Si le document network existe mais pas le direct : arrêt inconnu -> 404, connu -> 503.
                await db.save_document(
                    pool,
                    "network",
                    json.dumps({"lines": [], "stops": [{"id": "s2"}]}).encode("utf-8"),
                    None,
                    datetime.now(UTC),
                )
                assert (await client.get("/api/stops/INCONNU/departures")).status_code == 404
                assert (await client.get("/api/stops/s2/departures")).status_code == 503
        finally:
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_api_starts_and_serves_static_without_redis_or_postgres():
    async def scenario():
        class DownRedis:
            async def get(self, *a, **k):
                raise OSError("redis unavailable")

            async def hget(self, *a, **k):
                raise OSError("redis unavailable")

            async def hgetall(self, *a, **k):
                raise OSError("redis unavailable")

            async def exists(self, *a, **k):
                raise OSError("redis unavailable")

        api_app = main.create_app(
            pool=None,
            redis=DownRedis(),
            database_url="",
            redis_url="",
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=api_app), base_url="http://test"
        ) as client:
            assert (await client.get("/api/health")).status_code == 200
            assert (await client.get("/style.css")).status_code == 200
            for path in (
                "/api/network",
                "/api/relief",
                "/api/timetable",
                "/api/vehicles",
                "/api/stops/s2/departures",
                "/api/trips/T1",
                "/api/alerts",
                "/api/status",
            ):
                resp = await client.get(path)
                assert resp.status_code == 503, f"{path} a renvoyé {resp.status_code}"

    run_async(scenario())


def test_api_never_makes_external_http_calls(monkeypatch):
    # backend.main n'importe même pas httpx.
    assert "httpx" not in main.__dict__

    def forbidden(*args, **kwargs):
        raise AssertionError("L'API ne doit faire aucun appel HTTP externe")

    monkeypatch.setattr(httpx.AsyncClient, "send", forbidden)

    async def scenario():
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        try:
            api_app = main.create_app(pool=None, redis=r, database_url="", redis_url="")
            transport = httpx.ASGITransport(app=api_app)
            # Appelle directement l'application ASGI sans passer par AsyncClient.send patché.
            scope = {
                "type": "http",
                "asgi": {"version": "3.0"},
                "http_version": "1.1",
                "method": "GET",
                "scheme": "http",
                "path": "/api/health",
                "raw_path": b"/api/health",
                "query_string": b"",
                "headers": [],
                "server": ("test", 80),
                "client": ("127.0.0.1", 12345),
            }
            statuses = []

            async def receive():
                return {"type": "http.request", "body": b"", "more_body": False}

            async def send(message):
                if message["type"] == "http.response.start":
                    statuses.append(message["status"])

            for path in ("/api/health", "/api/vehicles", "/api/network", "/api/status"):
                scope["path"] = path
                scope["raw_path"] = path.encode()
                await api_app(scope, receive, send)
            assert statuses == [200, 503, 503, 200]
        finally:
            await r.aclose()

    run_async(scenario())


def test_sante_reports_stale_positions_and_missing_backup(pg_url):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock, mono = FakeClock(float(BASE)), FakeClock(100.0)
        app = main.create_app(pool=pool, redis=r, clock=clock, monotonic=mono)

        async def backup(age):
            when = datetime.fromtimestamp(clock.now - age, UTC)
            await db.save_document(pool, "sauvegarde", b"", None, when)

        async def positions(read_age, vehicle_ages=()):
            await live.set_status(r, "tam-live", True, clock.now - read_age)
            vehicles = [{"id": str(i), "time": clock.now - age} for i, age in enumerate(vehicle_ages)]
            await live.put(r, "live:vehicles", {"vehicles": vehicles})

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:

            async def check(positions_ok, backup_ok):
                mono.now += main.SONDE_CACHE_S
                response = await client.get("/api/sante")
                ok = positions_ok and backup_ok
                assert response.json() == {"ok": ok, "positions": positions_ok, "sauvegarde": backup_ok}
                assert response.status_code == (200 if ok else 503)
                assert (await client.head("/api/sante")).status_code == response.status_code

            await check(False, False)  # rien n'a encore été relevé ni copié
            await backup(3600)
            await positions(20, [30, 4000])
            await check(True, True)
            await positions(330)  # la nuit : un relevé toutes les 5 minutes, sans véhicule
            await check(True, True)
            await positions(1000, [30])  # le collecteur ne relève plus
            await check(False, True)
            await positions(20, [1000, 4000])  # la TaM renvoie toujours les mêmes positions
            await check(False, True)
            await positions(20, [30])
            await backup(27 * 3600)
            await check(True, False)

            # Le résultat sert à tous pendant quelques secondes.
            await backup(0)
            assert (await client.get("/api/sante")).status_code == 503
            await check(True, True)
        await pool.close()

    run_async(scenario())


def test_api_trip_returns_accuracy_or_empty_list():
    async def scenario():
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        try:
            await live.put_map(
                r,
                "live:trips",
                {
                    "T_ACC": {
                        "stops": [{"name": "Comédie", "time": BASE + 120, "delay": 0}],
                        "accuracy": [[BASE - 60, 18], [BASE - 30, -7]],
                    },
                    "T_OLD": {
                        "stops": [{"name": "Gare", "time": BASE + 120, "delay": 0}],
                    },
                },
            )
            api_app = main.create_app(pool=None, redis=r, clock=clock)
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=api_app), base_url="http://test"
            ) as client:
                with_acc = await client.get("/api/trips/T_ACC")
                assert with_acc.status_code == 200
                assert with_acc.json()["accuracy"] == [[BASE - 60, 18], [BASE - 30, -7]]

                without_acc = await client.get("/api/trips/T_OLD")
                assert without_acc.status_code == 200
                assert without_acc.json()["accuracy"] == []
        finally:
            await r.aclose()

    run_async(scenario())
