import asyncio
import io
import json
import os
import tempfile
import zipfile
from datetime import date, datetime, timezone
from email.utils import format_datetime

import asyncpg
import fakeredis
import httpx
import pytest
from google.transit import gtfs_realtime_pb2 as pb

from backend import context as ctx
from backend import db, events as ev, live, sources
from backend.collector import (
    NIGHT_PERIOD_S,
    Collector,
    Scheduler,
    check_health,
    next_paris_time,
)
from backend.ridership import PARIS

UTC = timezone.utc
BASE = int(datetime(2026, 6, 10, 12, 0, tzinfo=PARIS).timestamp())


class FakeClock:
    def __init__(self, now: float = float(BASE)):
        self.now = now

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


async def instant_sleep(seconds: float) -> None:
    await asyncio.sleep(0)


def run_async(coro, timeout: float = 30.0):
    return asyncio.run(asyncio.wait_for(coro, timeout=timeout))


@pytest.fixture(scope="module")
def pg_url():
    external = os.environ.get("TEST_DATABASE_URL")
    if external:
        if not external.split("?")[0].endswith("_test"):
            pytest.fail("TEST_DATABASE_URL doit désigner une base dont le nom finit par _test")
        yield external
        return
    import pgserver

    with tempfile.TemporaryDirectory(prefix="pgtest_col_") as tmp:
        with pgserver.get_server(tmp) as server:
            yield server.get_uri()


async def _fresh_pool(url: str) -> asyncpg.Pool:
    pool = await db.connect(url)
    async with pool.acquire() as conn:
        await conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
    await db.migrate(pool)
    return pool


def make_gtfs() -> bytes:
    files = {
        "routes": (
            "route_id,route_short_name,route_long_name,route_type,route_color,route_text_color\n"
            "1,1,Mosson - Odysseum,0,005CA9,FFFFFF\n"
            "6,6,Six,3,E94190,FFFFFF\n"
        ),
        "trips": (
            "route_id,service_id,trip_id,trip_headsign,direction_id,block_id\n"
            "1,S1,T1,Odysseum,0,B1\n"
            "6,S1,T2,Hôpital,0,B2\n"
        ),
        "stops": (
            "stop_id,stop_name,stop_lat,stop_lon\n"
            "s1,Mosson,43.6160,3.8200\n"
            "s2,Comédie,43.6085,3.8795\n"
            "s3,Comédie,43.6087,3.8797\n"
            "s4,Odysseum,43.6035,3.9190\n"
        ),
        "stop_times": (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            "T1,12:00:00,12:00:00,s1,1\n"
            "T1,12:10:00,12:10:00,s2,2\n"
            "T1,12:20:00,12:20:00,s4,3\n"
            "T2,12:05:00,12:05:00,s3,1\n"
            "T2,12:15:00,12:15:00,s4,2\n"
        ),
        "calendar_dates": (
            "service_id,date,exception_type\n"
            "S1,20260610,1\n"
            "S1,20260611,1\n"
        ),
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        for name, content in files.items():
            archive.writestr(f"{name}.txt", content)
    return buf.getvalue()


def make_tram_track() -> bytes:
    return json.dumps(
        {
            "features": [
                {
                    "properties": {"num_exploitation": 1},
                    "geometry": {
                        "type": "LineString",
                        "coordinates": [[3.8200, 43.6160], [3.8795, 43.6085], [3.9190, 43.6035]],
                    },
                }
            ]
        }
    ).encode("utf-8")


def make_empty_tracks() -> bytes:
    return json.dumps({"features": []}).encode("utf-8")


def make_vehicle_pb(now: float, vehicles: list[dict]) -> bytes:
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    feed.header.timestamp = int(now)
    for spec in vehicles:
        v = feed.entity.add(id=spec["id"]).vehicle
        v.vehicle.id = spec["id"]
        v.trip.trip_id = spec.get("trip_id", "")
        v.trip.route_id = spec.get("route_id", "1")
        v.position.latitude = spec.get("lat", 43.6160)
        v.position.longitude = spec.get("lon", 3.8200)
        v.position.bearing = spec.get("bearing", 90.0)
        v.position.speed = spec.get("speed", 8.0)
        v.timestamp = int(spec.get("ts", now - 5))
    return feed.SerializeToString()


def make_trip_update_pb(now: float, trips: list[dict]) -> bytes:
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    feed.header.timestamp = int(now)
    for spec in trips:
        tu = feed.entity.add(id=spec["trip_id"]).trip_update
        tu.trip.trip_id = spec["trip_id"]
        tu.trip.route_id = spec.get("route_id", "1")
        for stop in spec.get("stops", ()):
            s = tu.stop_time_update.add(stop_id=stop["stop_id"])
            if "arr" in stop:
                s.arrival.time = int(stop["arr"])
                s.arrival.delay = int(stop.get("delay", 0))
            if "dep" in stop:
                s.departure.time = int(stop["dep"])
                s.departure.delay = int(stop.get("delay", 0))
    return feed.SerializeToString()


def make_alert_pb(now: float, alerts: list[dict]) -> bytes:
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    feed.header.timestamp = int(now)
    for spec in alerts:
        a = feed.entity.add(id=spec["id"]).alert
        period = a.active_period.add()
        period.start = int(spec.get("start", now - 600))
        if spec.get("end"):
            period.end = int(spec["end"])
        for line_id in spec.get("lines", ("1",)):
            a.informed_entity.add(route_id=line_id)
        a.description_text.translation.add(text=spec["text"], language="fr")
    return feed.SerializeToString()


def test_full_cycle_redis_and_postgres_and_304_reuse(pg_url, tmp_path):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        gtfs_bytes = make_gtfs()
        calls: list[str] = []
        mode = {"live": "200", "alerts": "200"}
        lm_header = format_datetime(datetime.fromtimestamp(clock.now - 5, UTC), usegmt=True)
        locks = []

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            calls.append(url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=gtfs_bytes, headers={"Last-Modified": lm_header})
            if url == sources.TRAM_TRACKS_URL:
                return httpx.Response(200, content=make_tram_track())
            if url in (sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == sources.VEHICLES_URL:
                if mode["live"] == "304":
                    assert request.headers.get("if-modified-since") == lm_header
                    return httpx.Response(304)
                return httpx.Response(
                    200,
                    content=make_vehicle_pb(
                        clock.now,
                        [{"id": "2001", "trip_id": "T1", "route_id": "1", "ts": clock.now - 5}],
                    ),
                    headers={"Last-Modified": lm_header},
                )
            if url == sources.TRIP_UPDATES_URL:
                if mode["live"] == "304":
                    return httpx.Response(304)
                return httpx.Response(
                    200,
                    content=make_trip_update_pb(
                        clock.now,
                        [
                            {
                                "trip_id": "T1",
                                "route_id": "1",
                                "stops": [
                                    {"stop_id": "s1", "dep": BASE - 130, "delay": 30},
                                    {"stop_id": "s2", "dep": BASE + 120, "delay": 60},
                                    {"stop_id": "s4", "arr": BASE + 600, "delay": 60},
                                ],
                            }
                        ],
                    ),
                    headers={"Last-Modified": lm_header},
                )
            if url == sources.ALERTS_URL:
                if mode["alerts"] == "304":
                    return httpx.Response(304)
                return httpx.Response(
                    200,
                    content=make_alert_pb(
                        clock.now, [{"id": "A1", "text": "Travaux Comédie", "lines": ["1"], "end": BASE + 3600}]
                    ),
                    headers={"Last-Modified": lm_header},
                )
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col.lock)
                assert await col.wait_for_lock() is True
                assert await col.bootstrap() is True

                # Vérifie save_network (tous les quais référencés avec leur station_id) + documents.
                stops = {row["id"]: row["station_id"] for row in await pool.fetch("SELECT id, station_id FROM stops")}
                assert stops == {"s1": "s1", "s2": "s2", "s3": "s2", "s4": "s4"}
                for doc_name in ("gtfs.zip", "network", "relief", "timetable"):
                    assert await db.load_document(pool, doc_name) is not None
                assert await pool.fetchval("SELECT count(*) FROM trips") == 2  # T1 et T2 prévus

                # Cycle complet live + alertes.
                delay = await col.tick_live()
                assert 10.0 <= delay <= 40.0
                await col.tick_alerts()

                # Vérifie Redis.
                veh = await live.get(r, "live:vehicles")
                assert len(veh["vehicles"]) == 1 and veh["vehicles"][0]["id"] == "2001"
                dep = await live.get_field(r, "live:departures", "s2")
                assert dep is not None and len(dep["departures"]) == 1
                assert dep["departures"][0]["trip"] == "T1"
                trip = await live.get_field(r, "live:trips", "T1")
                assert trip is not None and len(trip["stops"]) == 2
                alerts = await live.get(r, "live:alerts")
                assert len(alerts) == 1 and alerts[0]["id"] == "A1"
                assert await live.get(r, "state:crowding") is not None

                # Vérifie PostgreSQL : positions, passages (s1 dépassé > 120 s), trips (vehicle_id), alerts.
                assert await pool.fetchval("SELECT count(*) FROM positions") == 1
                assert await pool.fetchval("SELECT count(*) FROM passages") == 1
                assert await pool.fetchval("SELECT vehicle_id FROM trips WHERE trip_id = 'T1'") == "2001"
                assert await pool.fetchval("SELECT count(*) FROM alerts") == 1

                # Cycle suivant en 304 : contenu décodé réutilisé, aucun doublon de passage.
                mode["live"] = "304"
                mode["alerts"] = "304"
                clock.advance(35)
                await col.tick_live()
                await col.tick_alerts()
                assert await pool.fetchval("SELECT count(*) FROM passages") == 1
                assert await live.get(r, "live:vehicles") is not None
                assert (await live.statuses(r))["tam-live"]["error"] is None

                # Tâche continue saine : aucun spam dans job_runs.
                assert await pool.fetchval("SELECT count(*) FROM job_runs WHERE job = 'tam-live'") == 0
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_corrupt_feed_forgets_last_modified_and_stale_expires_and_vehicles_without_tu(pg_url, tmp_path):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        lm = format_datetime(datetime.fromtimestamp(clock.now, UTC), usegmt=True)
        state = {"v": "ok", "tu": "ok"}
        locks = []

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == sources.VEHICLES_URL:
                if state["v"] == "corrupt":
                    return httpx.Response(200, content=b"<html>502</html>")
                return httpx.Response(
                    200,
                    content=make_vehicle_pb(clock.now, [{"id": "2001", "trip_id": "T1", "route_id": "1"}]),
                    headers={"Last-Modified": lm},
                )
            if url == sources.TRIP_UPDATES_URL:
                if state["tu"] == "error":
                    return httpx.Response(503)
                return httpx.Response(
                    200,
                    content=make_trip_update_pb(
                        clock.now,
                        [{"trip_id": "T1", "route_id": "1", "stops": [{"stop_id": "s2", "dep": clock.now + 60}]}],
                    ),
                    headers={"Last-Modified": lm},
                )
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col.lock)
                await col.wait_for_lock()
                await col.bootstrap()
                await col.tick_live()
                assert col.tam.last_modified(sources.VEHICLES_URL) == lm

                # Contenu véhicules illisible -> forget + garde l'ancien (< 300 s).
                state["v"] = "corrupt"
                state["tu"] = "error"
                clock.advance(40)
                await col.tick_live()
                assert col.tam.last_modified(sources.VEHICLES_URL) is None
                assert await live.get(r, "live:vehicles") is not None
                # Transition succès -> échec enregistrée une fois dans job_runs.
                assert await pool.fetchval("SELECT count(*) FROM job_runs WHERE job = 'tam-live' AND ok = false") == 1

                # Après > 300 s sans réponse valable, ne réécrit plus les clés live:*.
                await r.delete("live:vehicles", "live:departures", "live:trips")
                clock.advance(310)
                await col.tick_live()
                assert await live.get(r, "live:vehicles") is None
                assert await r.exists("live:departures") == 0

                # Véhicules reviennent seuls (TripUpdate toujours en panne) : live:vehicles écrit, departures absent.
                state["v"] = "ok"
                await col.tick_live()
                assert await live.get(r, "live:vehicles") is not None
                assert await r.exists("live:departures") == 0

                # Retour complet -> transition échec -> succès enregistrée.
                state["tu"] = "ok"
                await col.tick_live()
                assert await pool.fetchval("SELECT count(*) FROM job_runs WHERE job = 'tam-live' AND ok = true") == 1
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_429_pauses_alerts_and_survives_restart(pg_url, tmp_path):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        gtfs_bytes = make_gtfs()
        hits = []
        fail_429 = True
        locks = []

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            hits.append(url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=gtfs_bytes)
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == sources.VEHICLES_URL and fail_429:
                return httpx.Response(429, headers={"Retry-After": "120"})
            if url == sources.VEHICLES_URL:
                return httpx.Response(200, content=make_vehicle_pb(clock.now, []))
            if url == sources.TRIP_UPDATES_URL:
                return httpx.Response(200, content=make_trip_update_pb(clock.now, []))
            if url == sources.ALERTS_URL:
                return httpx.Response(200, content=make_alert_pb(clock.now, []))
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col1 = Collector(pool, r, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col1.lock)
                await col1.wait_for_lock()
                await col1.bootstrap()

                hits.clear()
                delay = await col1.tick_live()
                assert delay == pytest.approx(120.0)
                assert hits == [sources.VEHICLES_URL]
                assert await live.get(r, live.PAUSE_KEY) == clock.now + 120.0

                # Alertes aussi suspendues : aucun appel HTTP envoyé.
                alert_delay = await col1.tick_alerts()
                assert alert_delay == pytest.approx(120.0)
                assert hits == [sources.VEHICLES_URL]
                await col1.lock.release()

                # Redémarrage d'un nouveau collecteur : relit tam:pause et n'appelle rien avant la fin.
                clock.advance(60)
                col2 = Collector(pool, r, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col2.lock)
                await col2.wait_for_lock()
                await col2.bootstrap()
                assert col2.tam.paused_until == clock.now + 60.0
                # GTFS déjà frais en base : aucun appel réseau au redémarrage non plus.
                assert hits == [sources.VEHICLES_URL]
                assert await col2.tick_live() == pytest.approx(60.0)
                assert await col2.tick_alerts() == pytest.approx(60.0)
                assert hits == [sources.VEHICLES_URL]

                # Après la fin de la pause, les appels reprennent.
                fail_429 = False
                clock.advance(61)
                await col2.tick_live()
                assert sources.VEHICLES_URL in hits[1:]
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_restart_skips_gtfs_download_and_deduplicates_passages_and_ignores_bad_state(pg_url, tmp_path):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        gtfs_downloads = 0
        lm = format_datetime(datetime.fromtimestamp(clock.now, UTC), usegmt=True)
        locks = []

        def handler(request: httpx.Request) -> httpx.Response:
            nonlocal gtfs_downloads
            url = str(request.url)
            if url == sources.GTFS_URL:
                gtfs_downloads += 1
                return httpx.Response(200, content=make_gtfs(), headers={"Last-Modified": lm})
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == sources.VEHICLES_URL:
                return httpx.Response(
                    200, content=make_vehicle_pb(clock.now, [{"id": "2001", "trip_id": "T1", "route_id": "1"}])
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
                                    {"stop_id": "s1", "dep": BASE - 130, "delay": 0},
                                    {"stop_id": "s2", "dep": BASE + 60, "delay": 0},
                                ],
                            }
                        ],
                    ),
                )
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col1 = Collector(pool, r, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col1.lock)
                await col1.wait_for_lock()
                await col1.bootstrap()
                assert gtfs_downloads == 1
                await col1.tick_live()
                assert await pool.fetchval("SELECT count(*) FROM passages") == 1
                await col1.save_state()
                await col1.lock.release()

                # Redémarrage : GTFS frais -> 0 nouveau téléchargement, s1 déjà émis -> pas de doublon.
                clock.advance(40)
                col2 = Collector(pool, r, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col2.lock)
                await col2.wait_for_lock()
                await col2.bootstrap()
                assert gtfs_downloads == 1
                assert col2.tam.last_modified(sources.GTFS_URL) == lm
                assert list(col2._pending_passages) == []
                await col2.tick_live()
                # s1 n'est pas réémis (toujours 1 passage en base) ; quand s2 dépasse +120 s, il arrive.
                assert await pool.fetchval("SELECT count(*) FROM passages") == 1
                clock.advance(160)
                await col2.tick_live()
                assert await pool.fetchval("SELECT count(*) FROM passages") == 2
                await col2.lock.release()

                # État corrompu dans Redis : le redémarrage l'ignore sans planter.
                await r.set("state:crowding", "{invalide")
                col3 = Collector(pool, r, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col3.lock)
                await col3.wait_for_lock()
                assert await col3.bootstrap() is True
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_db_outage_queues_passages_and_flushes_on_recovery(pg_url, tmp_path):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        locks = []

        class FlakyLock(db.CollectorLock):
            def __init__(self, p):
                super().__init__(p)
                self.db_down = False

            async def verify(self, timeout: float = 3.0) -> str:
                if self.db_down:
                    return "db_down"
                return await super().verify(timeout=timeout)

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == sources.VEHICLES_URL:
                return httpx.Response(
                    200, content=make_vehicle_pb(clock.now, [{"id": "2001", "trip_id": "T1", "route_id": "1"}])
                )
            if url == sources.TRIP_UPDATES_URL:
                return httpx.Response(
                    200,
                    content=make_trip_update_pb(
                        clock.now,
                        [{"trip_id": "T1", "route_id": "1", "stops": [{"stop_id": "s1", "dep": BASE - 130, "delay": 0}]}],
                    ),
                )
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                flaky_lock = FlakyLock(pool)
                locks.append(flaky_lock)
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path, lock=flaky_lock)
                await col.wait_for_lock()
                await col.bootstrap()

                # Base en panne : le direct continue dans Redis, le passage reste dans la file.
                flaky_lock.db_down = True
                await col.tick_live()
                assert await live.get(r, "live:vehicles") is not None
                assert len(col._pending_passages) == 1
                assert await pool.fetchval("SELECT count(*) FROM passages") == 0

                # La base revient : le passage en file est écrit sans perte.
                flaky_lock.db_down = False
                clock.advance(35)
                await col.tick_live()
                assert len(col._pending_passages) == 0
                assert await pool.fetchval("SELECT count(*) FROM passages") == 1
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_redis_outage_does_not_stop_postgres_history(pg_url, tmp_path):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        clock = FakeClock(float(BASE))
        locks = []

        class BrokenRedis:
            async def get(self, *a, **k):
                raise OSError("redis down")

            async def set(self, *a, **k):
                raise OSError("redis down")

            async def hset(self, *a, **k):
                raise OSError("redis down")

            async def hget(self, *a, **k):
                raise OSError("redis down")

            async def delete(self, *a, **k):
                raise OSError("redis down")

            def pipeline(self, *a, **k):
                raise OSError("redis down")

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == sources.VEHICLES_URL:
                return httpx.Response(
                    200, content=make_vehicle_pb(clock.now, [{"id": "2001", "trip_id": "T1", "route_id": "1"}])
                )
            if url == sources.TRIP_UPDATES_URL:
                return httpx.Response(
                    200,
                    content=make_trip_update_pb(
                        clock.now,
                        [{"trip_id": "T1", "route_id": "1", "stops": [{"stop_id": "s1", "dep": BASE - 130, "delay": 0}]}],
                    ),
                )
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, BrokenRedis(), client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col.lock)
                await col.wait_for_lock()
                await col.bootstrap()
                await col.tick_live()
                assert await pool.fetchval("SELECT count(*) FROM positions") == 1
                assert await pool.fetchval("SELECT count(*) FROM passages") == 1
        finally:
            for lk in locks:
                await lk.release()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_lost_lock_and_second_collector_makes_zero_external_calls(pg_url, tmp_path):
    async def scenario():
        pool1 = await _fresh_pool(pg_url)
        pool2 = await db.connect(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        calls_col1 = []
        calls_col2 = []
        locks = []

        def make_handler(bucket):
            def handler(request: httpx.Request) -> httpx.Response:
                url = str(request.url)
                bucket.append(url)
                if url == sources.GTFS_URL:
                    return httpx.Response(200, content=make_gtfs())
                if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                    return httpx.Response(200, content=make_empty_tracks())
                if url == sources.VEHICLES_URL:
                    return httpx.Response(200, content=make_vehicle_pb(clock.now, []))
                if url == sources.TRIP_UPDATES_URL:
                    return httpx.Response(200, content=make_trip_update_pb(clock.now, []))
                return httpx.Response(404)

            return handler

        try:
            async with (
                httpx.AsyncClient(transport=httpx.MockTransport(make_handler(calls_col1))) as c1,
                httpx.AsyncClient(transport=httpx.MockTransport(make_handler(calls_col2))) as c2,
            ):
                col1 = Collector(pool1, r, c1, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col1.lock)
                await col1.wait_for_lock()
                await col1.bootstrap()
                await col1.tick_live()

                # Un second collecteur attend le verrou sans faire le moindre appel externe,
                # mais écrit son battement (healthcheck sain).
                waits = 0

                async def bounded_sleep(sec):
                    nonlocal waits
                    waits += 1
                    if waits >= 2:
                        col2.request_shutdown()
                    await asyncio.sleep(0)

                col2 = Collector(pool2, r, c2, clock=clock, sleep=bounded_sleep, data_dir=tmp_path)
                locks.append(col2.lock)
                await col2.run()
                assert calls_col2 == []
                assert await live.get(r, live.HEARTBEAT_KEY) == clock.now

                # Perte du verrou du premier collecteur : session tuée côté serveur + prise par pool2.
                calls_before = len(calls_col1)
                await r.delete("live:vehicles")
                pid = await col1.lock._conn.fetchval("SELECT pg_backend_pid()")
                await pool2.execute("SELECT pg_terminate_backend($1)", pid)
                other_lock = db.CollectorLock(pool2)
                locks.append(other_lock)
                assert await other_lock.acquire() is True

                await col1.tick_live()
                # Aucun appel externe ni écriture Redis après perte du verrou !
                assert len(calls_col1) == calls_before
                assert await live.get(r, "live:vehicles") is None
                assert col1._lock_lost.is_set()
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool1, timeout=2.0)
            await db.close_pool(pool2, timeout=2.0)

    run_async(scenario())


def test_graceful_shutdown_saves_state_releases_lock_and_closes_pool(pg_url, tmp_path):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        live_ticks = 0

        def handler(request: httpx.Request) -> httpx.Response:
            nonlocal live_ticks
            url = str(request.url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == sources.VEHICLES_URL:
                live_ticks += 1
                return httpx.Response(
                    200, content=make_vehicle_pb(clock.now, [{"id": "2001", "trip_id": "T1", "route_id": "1"}])
                )
            if url == sources.TRIP_UPDATES_URL:
                return httpx.Response(
                    200,
                    content=make_trip_update_pb(
                        clock.now,
                        [{"trip_id": "T1", "route_id": "1", "stops": [{"stop_id": "s1", "dep": BASE - 130, "delay": 0}]}],
                    ),
                )
            if url == sources.ALERTS_URL:
                return httpx.Response(200, content=make_alert_pb(clock.now, []))
            return httpx.Response(503)

        col = None
        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                async def slow_sleep(sec):
                    await asyncio.sleep(60)

                col = Collector(pool, r, client, clock=clock, sleep=slow_sleep, data_dir=tmp_path)
                task = asyncio.create_task(col.run())
                while await live.get(r, "live:vehicles") is None:
                    await asyncio.sleep(0.02)
                # Ajoute un passage en file pour vérifier que l'arrêt propre le vide avant de fermer.
                col._pending_passages.append(
                    (date(2026, 6, 10), "T1", "s2", datetime.fromtimestamp(BASE, UTC), datetime.fromtimestamp(BASE, UTC), False)
                )
                col.request_shutdown()
                await asyncio.wait_for(task, timeout=5.0)

                # État sauvegardé, passages vidés et verrou libéré : un autre verrou l'obtient aussitôt.
                assert await live.get(r, "state:crowding") is not None
                assert await pool.fetchval("SELECT count(*) FROM passages") == 2
                async with db.collector_lock(pool) as free:
                    assert free is True
        finally:
            if col is not None and col.lock is not None:
                await col.lock.release()
            await r.aclose()
            # Fermeture normale sans blocage (le verrou a bien été rendu).
            await asyncio.wait_for(pool.close(), timeout=3.0)

    run_async(scenario())


def test_night_mode_long_delay_and_ttl(pg_url, tmp_path):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        locks = []

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == sources.VEHICLES_URL:
                return httpx.Response(200, content=make_vehicle_pb(clock.now, []))
            if url == sources.TRIP_UPDATES_URL:
                return httpx.Response(200, content=make_trip_update_pb(clock.now, []))
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col.lock)
                await col.wait_for_lock()
                await col.bootstrap()
                delay = await col.tick_live()
                assert delay == float(NIGHT_PERIOD_S)
                assert await r.ttl("live:vehicles") >= 600
                assert await r.ttl("live:departures") >= 600
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_unknown_line_in_trips_batch_is_discarded_without_losing_valid_trips(pg_url, tmp_path):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        locks = []

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col.lock)
                await col.wait_for_lock()
                await col.bootstrap()

                day = date(2026, 6, 10)
                seen_at = datetime.fromtimestamp(BASE, UTC)
                # Injecte un lot mêlant une ligne inconnue ("999") et une ligne connue ("1").
                col._pending_trips.extend(
                    [
                        (day, "TRIP_BAD", "999", "Fantôme", "9001", seen_at, False),
                        (day, "TRIP_OK", "1", "Odysseum", "2001", seen_at, False),
                    ]
                )
                assert await col.flush_pending() is True
                saved = {row["trip_id"] for row in await pool.fetch("SELECT trip_id FROM trips")}
                assert "TRIP_OK" in saved
                assert "TRIP_BAD" not in saved
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_scheduler_paris_times_dst_and_weekly():
    # Avant le changement d'heure d'été (nuit du 28 au 29 mars 2026 : 02:00 -> 03:00).
    before_dst = datetime(2026, 3, 29, 1, 0, tzinfo=PARIS).timestamp()
    t_purge = next_paris_time(before_dst, 3, 30)
    assert datetime.fromtimestamp(t_purge, PARIS) == datetime(2026, 3, 29, 3, 30, tzinfo=PARIS)
    assert t_purge - before_dst == 90 * 60  # 1 h 30 réelles seulement

    # Exactement à l'heure prévue -> passe au lendemain.
    exact = datetime(2026, 6, 10, 4, 0, tzinfo=PARIS).timestamp()
    t_next = next_paris_time(exact, 4, 0)
    assert datetime.fromtimestamp(t_next, PARIS) == datetime(2026, 6, 11, 4, 0, tzinfo=PARIS)

    # Hebdomadaire (lundi 04:30) depuis mercredi 10 juin 2026 -> lundi 15 juin 2026.
    t_week = next_paris_time(exact, 4, 30, weekday=0)
    assert datetime.fromtimestamp(t_week, PARIS) == datetime(2026, 6, 15, 4, 30, tzinfo=PARIS)

    # Scheduler avec horloge injectée.
    clock = FakeClock(datetime(2026, 6, 10, 3, 20, tzinfo=PARIS).timestamp())
    sched = Scheduler(clock=clock)
    ran = []

    async def mark(name):
        ran.append(name)

    sched.add_daily("purge", 3, 30, lambda: mark("purge"))
    sched.add_daily("tam-gtfs", 4, 0, lambda: mark("tam-gtfs"))

    async def run():
        assert await sched.run_due() == []
        clock.advance(10 * 60)  # 03:30
        assert await sched.run_due() == ["purge"]
        assert await sched.run_due() == []  # pas deux fois
        clock.advance(30 * 60)  # 04:00
        assert await sched.run_due() == ["tam-gtfs"]

    run_async(run())
    assert ran == ["purge", "tam-gtfs"]


def test_context_jobs_respect_stored_cache_and_daily_record_run(pg_url, tmp_path):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        hits = []
        locks = []

        # Prépare un cache local lieux.json récent (doit éviter Wikidata/IGN).
        lieux_path = tmp_path / "lieux.json"
        lieux_path.write_text(
            json.dumps([{"name": "Zénith", "lat": 43.61, "lon": 3.92, "capacity": 5000, "aliases": ["zenith"]}]),
            encoding="utf-8",
        )
        os.utime(lieux_path, (clock.now, clock.now))

        weather_json = json.dumps(
            {
                "hourly": {
                    "time": [BASE // 3600 * 3600],
                    "temperature_2m": [22.0],
                    "precipitation": [5.0],
                    "wind_gusts_10m": [15.0],
                }
            }
        ).encode("utf-8")

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            hits.append(url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url.startswith(ctx.WEATHER_URL):
                return httpx.Response(200, content=weather_json)
            if url.startswith(ev.AGENDA_URL):
                return httpx.Response(200, content=json.dumps({"results": []}).encode("utf-8"))
            return httpx.Response(500)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
                locks.append(col.lock)
                await col.wait_for_lock()
                await col.bootstrap()

                await col.tick_weather()
                assert col.context.weather_reason(clock.now) == "Forte pluie"

                await col.tick_shows()
                assert not any(ev.WIKIDATA_URL in u for u in hits)

                # Tâche quotidienne : enregistre bien une ligne dans job_runs.
                await col.run_purge()
                assert await pool.fetchval("SELECT count(*) FROM job_runs WHERE job = 'purge' AND ok = true") == 1
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_healthcheck_reads_heartbeat(monkeypatch):
    async def scenario():
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        monkeypatch.setattr(live, "connect", lambda url, **kw: r)

        # Sans battement -> faux.
        assert await check_health("redis://unused", clock=clock) is False

        # Battement frais -> vrai.
        await live.put(r, live.HEARTBEAT_KEY, clock.now)
        assert await check_health("redis://unused", clock=clock) is True

        # Battement trop vieux -> faux.
        clock.advance(200)
        assert await check_health("redis://unused", clock=clock) is False

    run_async(scenario())


def test_the_heart_keeps_beating_during_a_long_pause_at_startup(tmp_path):
    async def scenario():
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock()
        beats = asyncio.Event()

        async def sleep(seconds):
            if seconds != 30:  # la pause demandée par la TaM ne finit jamais ici
                await asyncio.Event().wait()
            clock.advance(seconds)
            if clock.now >= BASE + 600:
                beats.set()
                await asyncio.Event().wait()
            await asyncio.sleep(0.001)

        def handler(request):
            if str(request.url) == sources.GTFS_URL:
                return httpx.Response(429, headers={"Retry-After": "3600"})
            return httpx.Response(200, content=make_empty_tracks())

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            col = Collector(None, r, client, clock=clock, sleep=sleep, data_dir=tmp_path)
            running = asyncio.create_task(col.run())
            await beats.wait()
            assert col.network is None
            assert await live.get(r, live.HEARTBEAT_KEY) >= clock.now - 60
            col.request_shutdown()
            await asyncio.wait_for(running, 5)
        await r.aclose()

    run_async(scenario())


def test_a_late_publication_never_brings_the_next_call_closer(tmp_path):
    async def scenario():
        clock = FakeClock()
        late = format_datetime(datetime.fromtimestamp(BASE - 50, UTC), usegmt=True)

        def handler(request):
            url = str(request.url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url == sources.VEHICLES_URL:
                body = make_vehicle_pb(clock.now, [{"id": "2001", "trip_id": "T1", "route_id": "1"}])
                return httpx.Response(200, content=body, headers={"Last-Modified": late})
            if url == sources.TRIP_UPDATES_URL:
                return httpx.Response(200, content=make_trip_update_pb(clock.now, []))
            return httpx.Response(200, content=make_empty_tracks())

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            col = Collector(None, None, client, clock=clock, sleep=instant_sleep, data_dir=tmp_path)
            assert await col.bootstrap()
            assert await col.tick_live() == 30

    run_async(scenario())
