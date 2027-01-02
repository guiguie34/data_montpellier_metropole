import asyncio
import io
import json
import logging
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
from backend import db, events as ev, jobs, live, sources
from backend.collector import (
    NIGHT_PERIOD_S,
    SHOWS_PERIOD_S,
    SNCF_DELAYS_PERIOD_S,
    WEATHER_PERIOD_S,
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
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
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
                assert 15.0 <= delay < 45.0
                await col.tick_alerts()

                # Vérifie Redis.
                veh = await live.get(r, "live:vehicles")
                assert len(veh["vehicles"]) == 1 and veh["vehicles"][0]["id"] == "2001"
                dep = await live.get_field(r, "live:departures", "s2")
                # T2 n'est pas dans le flux : sa ligne sans direct garde son horaire prévu.
                assert [(d["trip"], d.get("untracked", False)) for d in dep["departures"]] == [("T1", False), ("T2", True)]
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
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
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
                col1 = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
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
                col2 = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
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
                col1 = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
                locks.append(col1.lock)
                await col1.wait_for_lock()
                await col1.bootstrap()
                assert gtfs_downloads == 1
                await col1.tick_live()
                assert await pool.fetchval("SELECT count(*) FROM passages") == 1
                await col1.save_state()
                await col1.lock.release()

                # Redémarrage : GTFS frais -> 0 nouveau téléchargement, s1 déjà émis -> pas de doublon.
                # Le réseau publié par une ancienne version du code est remplacé.
                clock.advance(40)
                published, *_ = await db.load_document_info(pool, "network")
                await pool.execute("UPDATE documents SET body = 'ancien' WHERE name = 'network'")
                col2 = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
                locks.append(col2.lock)
                await col2.wait_for_lock()
                await col2.bootstrap()
                assert gtfs_downloads == 1
                assert (await db.load_document_info(pool, "network"))[0] == published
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
                col3 = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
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
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep, lock=flaky_lock)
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
                col = Collector(pool, BrokenRedis(), client, clock=clock, sleep=instant_sleep)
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
                col1 = Collector(pool1, r, c1, clock=clock, sleep=instant_sleep)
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

                col2 = Collector(pool2, r, c2, clock=clock, sleep=bounded_sleep)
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

                col = Collector(pool, r, client, clock=clock, sleep=slow_sleep)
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
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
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
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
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

        # Prépare un document `lieux` récent en base (doit éviter Wikidata/IGN).
        await db.save_document(
            pool,
            "lieux",
            json.dumps(
                [{"name": "Zénith", "lat": 43.61, "lon": 3.92, "capacity": 5000, "aliases": ["zenith"]}]
            ).encode("utf-8"),
            None,
            datetime.fromtimestamp(clock.now, UTC),
        )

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
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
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
            col = Collector(None, r, client, clock=clock, sleep=sleep)
            running = asyncio.create_task(col.run())
            await beats.wait()
            assert col.network is None
            assert await live.get(r, live.HEARTBEAT_KEY) >= clock.now - 60
            col.request_shutdown()
            await asyncio.wait_for(running, 5)
        await r.aclose()

    run_async(scenario())


def test_a_late_publication_is_asked_again_only_once(tmp_path):
    async def scenario():
        clock = FakeClock()
        published = [BASE - 16]
        asked = []

        def handler(request):
            url = str(request.url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.VEHICLES_URL, sources.TRIP_UPDATES_URL):
                asked.append("positions" if url == sources.VEHICLES_URL else "prévisions")
                stamp = format_datetime(datetime.fromtimestamp(published[0], UTC), usegmt=True)
                if request.headers.get("if-modified-since") == stamp:
                    return httpx.Response(304)
                body = (
                    make_vehicle_pb(clock.now, [{"id": "2001", "trip_id": "T1", "route_id": "1"}])
                    if url == sources.VEHICLES_URL
                    else make_trip_update_pb(clock.now, [])
                )
                return httpx.Response(200, content=body, headers={"Last-Modified": stamp})
            return httpx.Response(200, content=make_empty_tracks())

        async def tick(col):
            asked.clear()
            delay = await col.tick_live()
            clock.advance(delay)
            return delay, list(asked)

        both = ["positions", "prévisions"]
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            col = Collector(None, None, client, clock=clock, sleep=instant_sleep)
            assert await col.bootstrap()
            assert await tick(col) == (30, both)
            # Rien de neuf : une relance légère 10 s plus tard, puis retour au rythme normal.
            assert await tick(col) == (10, ["positions"])
            published[0] += 30
            assert await tick(col) == (20, both)
            # Flux figé : une seule relance en tout, puis un relevé toutes les 30 s.
            assert await tick(col) == (10, ["positions"])
            assert await tick(col) == (20, both)
            for _ in range(3):
                assert await tick(col) == (30, both)

    run_async(scenario())


# ---------- Helpers contexte ----------


def make_sncf_gtfs() -> bytes:
    """GTFS SNCF minimal avec trains sur les 10 et 11 juin 2026 à Saint-Roch."""
    files = {
        "stop_times": (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type\n"
            "TR_PAST,10:00:00,10:05:00,StopPoint:OCETGV INOUI-87773002,1,0,0\n"
            "TR_CANCEL,14:00:00,14:05:00,StopPoint:OCETGV INOUI-87773002,1,0,0\n"
            "TR_LATE,15:00:00,15:05:00,StopPoint:OCETGV INOUI-87773002,1,0,0\n"
            "TR_DAY2,09:00:00,09:05:00,StopPoint:OCETGV INOUI-87773002,1,0,0\n"
        ),
        "trips": (
            "route_id,service_id,trip_id\n"
            "R1,S10,TR_PAST\n"
            "R1,S10,TR_CANCEL\n"
            "R1,S10,TR_LATE\n"
            "R1,S11,TR_DAY2\n"
        ),
        "calendar_dates": (
            "service_id,date,exception_type\n"
            "S10,20260610,1\n"
            "S11,20260611,1\n"
        ),
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        for name, content in files.items():
            archive.writestr(f"{name}.txt", content)
    return buf.getvalue()


def make_sncf_delays_pb(
    *, canceled_ids: tuple[str, ...] = (), delayed: dict[str, int] | None = None, day_str: str = "20260610"
) -> bytes:
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    feed.header.timestamp = int(BASE)
    for trip_id in canceled_ids:
        tu = feed.entity.add(id=trip_id).trip_update
        tu.trip.trip_id = trip_id
        tu.trip.start_date = day_str
        tu.trip.schedule_relationship = pb.TripDescriptor.CANCELED
    for trip_id, delay_s in (delayed or {}).items():
        tu = feed.entity.add(id=trip_id).trip_update
        tu.trip.trip_id = trip_id
        tu.trip.start_date = day_str
        stop = tu.stop_time_update.add(stop_id="StopPoint:OCETGV INOUI-87773002")
        stop.arrival.delay = delay_s
        stop.departure.delay = delay_s
    return feed.SerializeToString()


def make_weather_json(base_ts: int, *, temp: float = 22.0, rain: float = 5.0, gusts: float = 15.0) -> bytes:
    h0 = base_ts // 3600 * 3600
    return json.dumps(
        {
            "hourly": {
                "time": [h0, h0 + 3600],
                "temperature_2m": [temp, temp + 1.0],
                "precipitation": [rain, 0.0],
                "wind_gusts_10m": [gusts, gusts],
            }
        }
    ).encode("utf-8")


def make_wikidata_json() -> bytes:
    return json.dumps(
        {
            "results": {
                "bindings": [
                    {
                        "name": {"value": "Opéra Comédie"},
                        "at": {"value": "Point(3.8795 43.6085)"},
                        "capacity": {"value": "2000"},
                        "aliases": {"value": "Grand Théâtre"},
                    },
                    {
                        "name": {"value": "Stade Odysseum"},
                        "at": {"value": "Point(3.9190 43.6035)"},
                        "capacity": {"value": "8000"},
                        "aliases": {"value": "Arène Odysseum"},
                    },
                ]
            }
        }
    ).encode("utf-8")


def make_ign_footprint_json() -> bytes:
    side = 50 / 111_200
    ring = [
        [3.8795, 43.6085],
        [3.8795, 43.6085 + side],
        [3.8795 + side / 0.7242, 43.6085 + side],
        [3.8795 + side / 0.7242, 43.6085],
    ]
    return json.dumps(
        {"features": [{"geometry": {"type": "Polygon", "coordinates": [[*ring, ring[0]]]}}]}
    ).encode("utf-8")


def make_agenda_json(shows: list[tuple[str, str, str, str]]) -> bytes:
    results = []
    for title, place, begin_iso, end_iso in shows:
        results.append(
            {
                "title_fr": title,
                "location_name": place,
                "timings": json.dumps([{"begin": begin_iso, "end": end_iso}]),
            }
        )
    return json.dumps({"results": results}).encode("utf-8")


def make_tourism_csv(rows: list[tuple[str, str, str, str]]) -> bytes:
    cols = (
        "Nom_du_POI",
        "Categories_de_POI",
        "Latitude",
        "Longitude",
        "Adresse_postale",
        "Code_postal_et_commune",
        "Periodes_regroupees",
        "Description",
    )
    quote = lambda v: '"' + v.replace('"', '""') + '"'  # noqa: E731
    lines = [",".join(cols)]
    for title, place, periods, desc in rows:
        lines.append(
            ",".join(
                map(
                    quote,
                    (title, "schema.org/Event", "43.6085", "3.8795", place, "34000#Montpellier", periods, desc),
                )
            )
        )
    return ("\n".join(lines) + "\n").encode("utf-8")


def test_restart_reuses_all_fresh_context_without_calls_and_matches_before(pg_url):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        hits: list[str] = []
        sleeps: list[float] = []
        locks = []

        async def track_sleep(seconds: float) -> None:
            sleeps.append(seconds)
            await asyncio.sleep(0)

        sncf_zip = make_sncf_gtfs()
        sncf_rt = make_sncf_delays_pb(delayed={"TR_LATE": 600})
        weather = make_weather_json(BASE, temp=23.0, rain=5.0)
        wikidata = make_wikidata_json()
        ign = make_ign_footprint_json()
        agenda = make_agenda_json(
            [("Concert d'été", "Opéra Comédie", "2026-06-10T20:00:00+02:00", "2026-06-10T22:00:00+02:00")]
        )
        tourism = make_tourism_csv(
            [
                (
                    "MARCHÉ COMÉDIE",
                    "Place de la Comédie",
                    "2026-06-10<->2026-06-10",
                    "Venez voir les 80 exposants, de 10h à 19h.",
                )
            ]
        )

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            hits.append(url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == ctx.SNCF_GTFS_URL:
                return httpx.Response(200, content=sncf_zip)
            if url == ctx.SNCF_UPDATES_URL:
                return httpx.Response(200, content=sncf_rt)
            if url.startswith(ctx.WEATHER_URL):
                return httpx.Response(200, content=weather)
            if url.startswith(ev.WIKIDATA_URL):
                return httpx.Response(200, content=wikidata)
            if url.startswith(ev.BUILDINGS_URL):
                return httpx.Response(200, content=ign)
            if url.startswith(ev.AGENDA_URL):
                return httpx.Response(200, content=agenda)
            if url == ev.TOURISM_URL:
                return httpx.Response(200, content=tourism)
            if url.startswith(ev.SPORT_URL + "searchteams.php"):
                if request.url.params.get("t") == "Montpellier":
                    return httpx.Response(200, content=json.dumps({"teams": [{"idTeam": "10"}]}).encode())
                return httpx.Response(200, content=json.dumps({"teams": []}).encode())
            if url.startswith(ev.SPORT_URL + "eventsnext.php"):
                return httpx.Response(
                    200,
                    content=json.dumps(
                        {
                            "events": [
                                {
                                    "idEvent": "M1",
                                    "idVenue": "V1",
                                    "idHomeTeam": "10",
                                    "strTimestamp": "2026-06-10T19:00:00",
                                    "strHomeTeam": "MHSC",
                                    "strAwayTeam": "Nice",
                                    "strSport": "Soccer",
                                }
                            ]
                        }
                    ).encode(),
                )
            if url.startswith(ev.SPORT_URL + "lookupvenue.php"):
                return httpx.Response(
                    200,
                    content=json.dumps(
                        {
                            "venues": [
                                {
                                    "strVenue": "Stade Odysseum",
                                    "strVenueAlternate": "",
                                    "intCapacity": "8000",
                                    "strMap": "43.6035, 3.9190",
                                }
                            ]
                        }
                    ).encode(),
                )
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col1 = Collector(pool, r, client, clock=clock, sleep=track_sleep)
                locks.append(col1.lock)
                await col1.wait_for_lock()
                await col1.bootstrap()

                assert await col1.tick_weather() == pytest.approx(WEATHER_PERIOD_S)
                assert await col1.run_venues(force=False) is None
                assert await col1.tick_shows() == pytest.approx(SHOWS_PERIOD_S)
                assert await col1.run_sncf_gtfs(force=False) is None
                assert await col1.tick_sncf_delays() == pytest.approx(SNCF_DELAYS_PERIOD_S)
                assert await col1.run_matches(force=False) is None
                assert await col1.run_fairs(force=False) is None

                # Pauses TheSportsDB conservées (2.5 s).
                assert jobs.SPORT_PAUSE_S in sleeps

                # Tous les documents de contexte et toutes les nouvelles tables sont remplis.
                for doc in ("sncf.zip", "lieux", "matchs", "marches", "spectacles", "meteo"):
                    assert await db.load_document(pool, doc) is not None
                assert await pool.fetchval("SELECT count(*) FROM weather") == 2
                assert await pool.fetchval("SELECT count(*) FROM trains") == 3
                assert await pool.fetchval("SELECT count(*) FROM venues") == 2
                event_sources = {
                    row["source"] for row in await pool.fetch("SELECT DISTINCT source FROM events")
                }
                assert event_sources == {"spectacles", "matchs", "marches"}

                before_weather = dict(col1.context.weather)
                before_events = list(col1.context.events)
                before_trains = list(col1.trains[date(2026, 6, 10)])
                before_rail = {k: list(v) for k, v in col1.context.rail.items()}
                before_midnight = col1.context.midnight
                await col1.lock.release()

                # Redémarrage 10 minutes plus tard : aucun appel de contexte.
                clock.advance(600)
                hits.clear()
                col2 = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
                locks.append(col2.lock)
                await col2.wait_for_lock()
                await col2.bootstrap()
                await col2._startup_context()
                next_weather_s = await col2.tick_weather()
                next_shows_s = await col2.tick_shows()

                assert hits == []  # ZÉRO appel externe !
                # Reprise du rythme selon l'âge réel : 50 min pour la météo, 5 h 50 pour les spectacles.
                assert next_weather_s == pytest.approx(WEATHER_PERIOD_S - 600)
                assert next_shows_s == pytest.approx(SHOWS_PERIOD_S - 600)

                # Contexte identique avant et après redémarrage (météo, événements, horaires SNCF).
                assert col2.context.weather == before_weather
                assert col2.context.events == before_events
                assert col2.trains[date(2026, 6, 10)] == before_trains

                # Les retards SNCF (5 min) peuvent être relus aussitôt, sans retélécharger sncf.zip.
                assert await col2.tick_sncf_delays() == pytest.approx(SNCF_DELAYS_PERIOD_S)
                assert hits == [ctx.SNCF_UPDATES_URL]
                assert col2.context.rail == before_rail
                assert col2.context.midnight == before_midnight
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_failing_source_keeps_old_copy_marks_failure_and_backs_off(pg_url):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        fail = {"weather": False, "agenda": False, "tourism": False, "sncf_rt": False}
        locks = []

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == ctx.SNCF_GTFS_URL:
                return httpx.Response(200, content=make_sncf_gtfs())
            if url == ctx.SNCF_UPDATES_URL:
                return httpx.Response(503) if fail["sncf_rt"] else httpx.Response(200, content=make_sncf_delays_pb())
            if url.startswith(ctx.WEATHER_URL):
                return httpx.Response(503) if fail["weather"] else httpx.Response(200, content=make_weather_json(int(clock.now)))
            if url.startswith(ev.WIKIDATA_URL):
                return httpx.Response(200, content=make_wikidata_json())
            if url.startswith(ev.BUILDINGS_URL):
                return httpx.Response(200, content=make_ign_footprint_json())
            if url.startswith(ev.AGENDA_URL):
                if fail["agenda"]:
                    return httpx.Response(503)
                return httpx.Response(
                    200,
                    content=make_agenda_json(
                        [("Pièce de théâtre", "Opéra Comédie", "2026-06-10T20:00:00+02:00", "2026-06-10T22:00:00+02:00")]
                    ),
                )
            if url == ev.TOURISM_URL:
                if fail["tourism"]:
                    return httpx.Response(503)
                return httpx.Response(
                    200,
                    content=make_tourism_csv(
                        [("MARCHÉ TEST", "Comédie", "2026-06-10<->2026-06-12", "70 chalets, de 10h à 19h.")]
                    ),
                )
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
                locks.append(col.lock)
                await col.wait_for_lock()
                await col.bootstrap()

                # Chargement initial sain.
                await col.tick_weather()
                await col.tick_shows()
                await col.run_fairs(force=False)
                await col.tick_sncf_delays()
                assert col.context.weather_reason(clock.now) == "Forte pluie"
                assert len(col.context.events) == 4  # 1 spectacle + 3 jours de marché

                # Toutes les sources testées expirent et tombent en panne.
                clock.advance(25 * 3600)
                fail["weather"] = True
                fail["agenda"] = True
                fail["tourism"] = True
                fail["sncf_rt"] = True

                # Météo en panne : ancienne copie conservée, statut ÉCHEC + attente 5, 15, 60 min.
                assert await col.tick_weather() == pytest.approx(5 * 60)
                assert col.context.weather != {}  # l'ancienne copie sert encore
                st = await live.statuses(r)
                assert st["meteo"]["error"] == "HTTP 503"
                assert st["meteo"]["last_error"] == clock.now
                assert await pool.fetchval("SELECT count(*) FROM job_runs WHERE job = 'meteo' AND ok = false") == 1

                assert await col.tick_weather() == pytest.approx(15 * 60)
                assert await col.tick_weather() == pytest.approx(60 * 60)
                assert await col.tick_weather() == pytest.approx(60 * 60)  # plafonné à 60 min (période normale)

                # Retards SNCF : jamais au-delà de la période normale (5 min).
                assert await col.tick_sncf_delays() == pytest.approx(5 * 60)
                assert await col.tick_sncf_delays() == pytest.approx(5 * 60)

                # Spectacles en panne : ancienne copie conservée, statut ÉCHEC, attente croissante.
                assert await col.tick_shows() == pytest.approx(5 * 60)
                assert any(e.title == "Pièce de théâtre" for e in col.context.events)
                assert (await live.statuses(r))["spectacles"]["error"] == "HTTP 503"

                # Marchés en panne : ancienne copie conservée, statut ÉCHEC, et fichier temp nettoyé.
                before_tmp = set(os.listdir(tempfile.gettempdir()))
                assert await col.run_fairs(force=True) == pytest.approx(5 * 60)
                after_tmp = set(os.listdir(tempfile.gettempdir()))
                assert not {f for f in (after_tmp - before_tmp) if f.startswith("tourisme_")}
                assert (await live.statuses(r))["marches"]["error"] == "HTTP 503"
                assert await col.run_fairs(force=True) == pytest.approx(15 * 60)

                # Le planificateur respecte l'attente croissante d'une tâche quotidienne en échec.
                sched = col.build_scheduler()
                marches_task = next(t for t in sched.tasks if t.name == "marches")
                marches_task.next_run = clock.now
                await sched.run_due()
                assert marches_task.next_run == pytest.approx(clock.now + 60 * 60)

                # Une source qui revient réussit même si les autres sont toujours en panne.
                fail["agenda"] = False
                delay = await col.tick_shows()
                assert delay == pytest.approx(SHOWS_PERIOD_S)
                assert (await live.statuses(r))["spectacles"]["error"] is None
                assert (await live.statuses(r))["meteo"]["error"] == "HTTP 503"
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_train_cancellation_and_day_rollover_at_5am_without_download(pg_url):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))  # 10 juin 2026 à 12:00 Paris
        hits: list[str] = []
        locks = []

        sncf_zip = make_sncf_gtfs()
        # À 12:00 : TR_PAST (10h) déjà passé, TR_CANCEL (14h) annulé, TR_LATE (15h) +15 min.
        sncf_rt = make_sncf_delays_pb(canceled_ids=("TR_CANCEL",), delayed={"TR_LATE": 900})
        tourism = make_tourism_csv(
            [
                ("MARCHÉ JOUR 1", "Comédie", "2026-06-10<->2026-06-10", "80 stands, de 10h à 18h."),
                ("MARCHÉ JOUR 2", "Comédie", "2026-06-11<->2026-06-11", "90 stands, de 10h à 18h."),
            ]
        )

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            hits.append(url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url == ctx.SNCF_GTFS_URL:
                return httpx.Response(200, content=sncf_zip)
            if url == ctx.SNCF_UPDATES_URL:
                return httpx.Response(200, content=sncf_rt)
            if url == ev.TOURISM_URL:
                return httpx.Response(200, content=tourism)
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
                locks.append(col.lock)
                await col.wait_for_lock()
                await col.bootstrap()

                # 1. Charge l'horaire complet du 10 juin puis applique les retards/annulations.
                await col.run_sncf_gtfs(force=False)
                await col.tick_sncf_delays()
                await col.run_fairs(force=False)

                day1 = date(2026, 6, 10)
                rows_day1 = {
                    row["trip_id"]: (row["canceled"], row["arrival"])
                    for row in await pool.fetch(
                        "SELECT trip_id, canceled, arrival FROM trains WHERE service_day = $1", day1
                    )
                }
                assert rows_day1["TR_PAST"][0] is False
                assert rows_day1["TR_CANCEL"][0] is True  # à venir et annulé -> canceled=true
                assert rows_day1["TR_LATE"][0] is False
                assert rows_day1["TR_LATE"][1] == datetime(2026, 6, 10, 15, 15, tzinfo=PARIS).astimezone(UTC)

                # 2. Avance jusqu'au changement de jour de service (11 juin 05:00 Paris).
                sched = col.build_scheduler()
                clock.now = datetime(2026, 6, 11, 5, 0, tzinfo=PARIS).timestamp()
                hits.clear()

                # Exécute la bascule de jour à 5 h (sans lancer matchs/sncf-gtfs).
                day_task = next(t for t in sched.tasks if t.name == "jour-service")
                assert day_task.next_run == clock.now
                await day_task.run()

                # Zéro téléchargement SNCF ou DATAtourisme !
                assert hits == []
                day2 = date(2026, 6, 11)
                assert [t.trip_id for t in col.trains[day2]] == ["TR_DAY2"]
                assert col.context.midnight == datetime(2026, 6, 11, 0, 0, tzinfo=PARIS).timestamp()
                assert await pool.fetchval("SELECT count(*) FROM trains WHERE service_day = $1", day2) == 1
                fair_titles = [e.title for e in col.known_events["marches"]]
                assert fair_titles == ["Marché jour 2"]
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_db_outage_preserves_memory_context_avoids_refetch_and_flushes_later(pg_url):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        weather_calls = 0
        temp = {"value": 22.0, "rain": 5.0}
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
            nonlocal weather_calls
            url = str(request.url)
            if url == sources.GTFS_URL:
                return httpx.Response(200, content=make_gtfs())
            if url in (sources.TRAM_TRACKS_URL, sources.BUS_TRACKS_URL, sources.BUSTRAM_TRACKS_URL):
                return httpx.Response(200, content=make_empty_tracks())
            if url.startswith(ctx.WEATHER_URL):
                weather_calls += 1
                return httpx.Response(
                    200, content=make_weather_json(int(clock.now), temp=temp["value"], rain=temp["rain"])
                )
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                flaky = FlakyLock(pool)
                locks.append(flaky)
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep, lock=flaky)
                await col.wait_for_lock()
                await col.bootstrap()

                # Relevé initial avec PostgreSQL sain.
                await col.tick_weather()
                assert weather_calls == 1
                assert col.context.weather_reason(clock.now) == "Forte pluie"

                # Panne PostgreSQL : la météo encore fraîche (10 min) n'est PAS rappelée.
                flaky.db_down = True
                clock.advance(600)
                delay = await col.tick_weather()
                assert weather_calls == 1
                assert delay == pytest.approx(WEATHER_PERIOD_S - 600)
                assert col.context.weather_reason(clock.now) == "Forte pluie"

                # Panne toujours en cours au bout d'1 h : nouvel appel, mémoire à jour, écriture en file.
                clock.advance(3100)
                temp["value"], temp["rain"] = 36.0, 0.0
                await col.tick_weather()
                assert weather_calls == 2
                assert col.context.weather_reason(clock.now) == "Forte chaleur"
                assert "meteo" in col._pending_docs
                assert col._pending_weather is not None
                # Pas encore écrit en base pendant la panne.
                max_temp = await pool.fetchval("SELECT max(temperature) FROM weather")
                assert max_temp == pytest.approx(23.0)

                # Toujours en panne 5 min plus tard : âge gardé en mémoire -> aucun nouvel appel.
                clock.advance(300)
                await col.tick_weather()
                assert weather_calls == 2

                # Retour de PostgreSQL : les écritures en attente sont vidées sans rappeler Open-Meteo.
                flaky.db_down = False
                await col.tick_weather()
                assert weather_calls == 2
                assert col._pending_docs == {}
                assert col._pending_weather is None
                max_temp = await pool.fetchval("SELECT max(temperature) FROM weather")
                assert max_temp == pytest.approx(37.0)
                doc = await db.load_document_info(pool, "meteo")
                assert doc is not None and doc[2].timestamp() == pytest.approx(clock.now - 300)
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_log_reports_changes_and_a_live_summary_but_not_every_run(caplog):
    clock = FakeClock(1_000_000.0)

    async def scenario():
        async with httpx.AsyncClient() as client:
            col = Collector(None, None, client, clock=clock)

            async def run(job, ok, error=None, continuous=True):
                caplog.clear()
                started = clock()
                clock.now += 2
                await col._record_status(job, started, ok, error, continuous=continuous)
                return [r.getMessage() for r in caplog.records]

            assert await run("meteo", True) == ["meteo : réussie en 2.0 s"]
            assert await run("meteo", True) == []  # rien de neuf
            assert await run("meteo", False, "HTTP 503") == ["meteo : en échec (HTTP 503)"]
            assert await run("meteo", False, "HTTP 503") == []  # panne déjà signalée
            assert await run("meteo", True) == ["meteo : rétablie"]
            assert await run("purge", True, continuous=False) == ["purge : réussie en 2.0 s"]
            assert await run("purge", True, continuous=False) == ["purge : réussie en 2.0 s"]

            await run("tam-live", True)
            await run("tam-live", False, "HTTP 503")
            col._live_vehicles = 133
            clock.now += 300
            assert await run("tam-live", True) == [
                "tam-live : rétablie",
                "tam-live : 2 réussies, 1 en échec en 5 min, 133 véhicules en circulation",
            ]
            assert await run("tam-live", True) == []

    with caplog.at_level(logging.INFO, logger="backend.collector"):
        run_async(scenario())


def test_bustram_promoted_and_stale_network_rebuilt_on_restart(pg_url):
    """Au redémarrage après mise à jour, l'ancien `network` (sans `vehicle`, A en bus) est remplacé."""
    gtfs_files = {
        "routes": (
            "route_id,route_short_name,route_long_name,route_type,route_color,route_text_color\n"
            "1,1,Mosson - Odysseum,0,005CA9,FFFFFF\n"
            "A,A,Sablassou - Europe,3,841932,FFFFFF\n"
            "6,6,Six,3,E94190,FFFFFF\n"
        ),
        "trips": (
            "route_id,service_id,trip_id,trip_headsign,direction_id,block_id\n"
            "1,S1,T1,Odysseum,0,B1\n"
            "A,S1,TA1,Sablassou,0,BA1\n"
            "6,S1,T6,Six,0,B6\n"
        ),
        "stops": (
            "stop_id,stop_name,stop_lat,stop_lon\n"
            "s1,Mosson,43.6160,3.8200\n"
            "s2,Place de l'Europe,43.6070166,3.8927384\n"
            "s3,Sablassou,43.6270166,3.9227384\n"
        ),
        "stop_times": (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            "T1,12:00:00,12:00:00,s1,1\nT1,12:10:00,12:10:00,s2,2\n"
            "TA1,12:00:00,12:00:00,s2,1\nTA1,12:10:00,12:10:00,s3,2\n"
            "T6,12:00:00,12:00:00,s1,1\nT6,12:10:00,12:10:00,s2,2\n"
        ),
        "calendar_dates": "service_id,date,exception_type\nS1,20260610,1\n",
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        for name, content in gtfs_files.items():
            archive.writestr(f"{name}.txt", content)
    gtfs_bytes = buf.getvalue()
    bustram_bytes = json.dumps(
        {
            "features": [
                {
                    "properties": {"nom_ligne": "Bustram A Place de l'Europe > Sablassou"},
                    "geometry": {
                        "type": "LineString",
                        "coordinates": [
                            [3.8927384, 43.6070166],
                            [3.9077384, 43.6170166],
                            [3.9227384, 43.6270166],
                        ],
                    },
                }
            ]
        }
    ).encode("utf-8")

    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        now_dt = datetime.fromtimestamp(clock.now, UTC)
        locks = []

        # Simule une base existante d'avant mise à jour : sources fraîches, mais ancien `network` sans `vehicle`.
        await db.save_network(
            pool,
            [
                ("1", "1", "Mosson - Odysseum", "tram", "#005CA9", "#FFFFFF"),
                ("A", "A", "Sablassou - Europe", "bus", "#841932", "#FFFFFF"),
                ("6", "6", "Six", "bus", "#E94190", "#FFFFFF"),
            ],
            [],
        )
        await db.save_document(pool, "gtfs.zip", gtfs_bytes, None, now_dt)
        await db.save_document(pool, "tram.json", make_tram_track(), None, now_dt)
        await db.save_document(pool, "bus.json", make_empty_tracks(), None, now_dt)
        await db.save_document(pool, "bustram.json", bustram_bytes, None, now_dt)
        old_network = json.dumps(
            {
                "lines": [
                    {"id": "1", "name": "1", "mode": "tram"},
                    {"id": "6", "name": "6", "mode": "bus"},
                    {"id": "A", "name": "A", "mode": "bus"},
                ],
                "stops": [],
            }
        ).encode("utf-8")
        await db.save_document(pool, "network", old_network, None, now_dt)
        await db.save_document(pool, "relief", json.dumps({"date": "2026-06-10"}).encode(), None, now_dt)
        await db.save_document(pool, "timetable", json.dumps({"date": "2026-06-10"}).encode(), None, now_dt)

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            if url == sources.VEHICLES_URL:
                return httpx.Response(
                    200,
                    content=make_vehicle_pb(
                        clock.now,
                        [
                            {
                                "id": "705",
                                "trip_id": "TA1",
                                "route_id": "A",
                                "lat": 43.6070166,
                                "lon": 3.8927384,
                                "ts": clock.now - 5,
                            }
                        ],
                    ),
                )
            if url == sources.TRIP_UPDATES_URL:
                return httpx.Response(
                    200,
                    content=make_trip_update_pb(
                        clock.now,
                        [
                            {
                                "trip_id": "TA1",
                                "route_id": "A",
                                "stops": [
                                    {"stop_id": "s2", "dep": BASE - 10, "delay": 0},
                                    {"stop_id": "s3", "arr": BASE + 300, "delay": 0},
                                ],
                            }
                        ],
                    ),
                )
            raise AssertionError(f"Téléchargement inattendu : {url}")

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
                locks.append(col.lock)
                await col.wait_for_lock()
                assert await col.bootstrap() is True

                # Le document `network` est reconstruit sans retélécharger GTFS ni tracés.
                net_doc = json.loads((await db.load_document(pool, "network"))[0])
                assert [(l["name"], l["mode"], l["vehicle"]) for l in net_doc["lines"]] == [
                    ("1", "tram", "tram"),
                    ("A", "tram", "bustram"),
                    ("6", "bus", "bus"),
                ]
                assert await pool.fetchval("SELECT mode FROM lines WHERE id = 'A'") == "tram"
                relief_doc = json.loads((await db.load_document(pool, "relief"))[0])
                assert any("A" in s["lines"] for s in relief_doc["sections"])

                # Un cycle temps réel place le bus sur sa ligne et estime son affluence, comme un tram.
                await col.tick_live()
                veh = (await live.get(r, "live:vehicles"))["vehicles"][0]
                assert veh["id"] == "705"
                assert veh["line"] == "A"
                assert veh["model"]["length"] == 12.2
                assert veh["model"]["livery"] == "ribbons"
                assert veh["motion"] is not None
                assert veh["crowding"] in ("low", "medium", "high")
                assert veh["why"]["index"] >= 0
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_record_errors_accumulates_rolls_service_day_and_ignores_non_finite(pg_url):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        # 4 h 30 Paris le 11 juin -> appartient encore au jour de service du 10 juin.
        before_rollover = datetime(2026, 6, 11, 4, 30, tzinfo=PARIS).timestamp()
        # 5 h 30 Paris le 11 juin -> nouveau jour de service (11 juin).
        after_rollover = datetime(2026, 6, 11, 5, 30, tzinfo=PARIS).timestamp()
        clock = FakeClock(before_rollover)
        locks = []

        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
                locks.append(col.lock)
                await col.wait_for_lock()

                # Écarts non finis, ligne vide ou élément mal formé : ignorés sans jamais lever.
                col.record_errors(
                    [
                        ("1", True, 20.4),
                        ("1", True, -40.2),
                        ("1", True, float("nan")),
                        ("1", True, float("inf")),
                        ("1", True, float("-inf")),
                        ("", True, 10.0),
                        ("1", True, True),
                        ("incomplet",),
                        ("1", False, 250.0),
                    ],
                    before_rollover,
                )
                col.record_errors(None, before_rollover)
                assert await col.flush_pending() is True
                assert col._pending_errors == {}

                # Deuxième écriture sur le même jour de service : additionne en base.
                col.record_errors([("1", True, 210.0)], before_rollover + 60)
                # Nouveau jour de service après 5 h Paris : ligne séparée.
                clock.now = after_rollover
                col.record_errors([("1", True, -15.0)], after_rollover)
                assert await col.flush_pending() is True

                rows = {
                    (row["service_day"], row["line_id"], row["learned"]): (
                        row["points"],
                        row["sum_abs_m"],
                        row["sum_m"],
                        row["within_50"],
                        row["over_200"],
                    )
                    for row in await pool.fetch("SELECT * FROM position_errors")
                }
                assert rows == {
                    (date(2026, 6, 10), "1", True): (3, 270, 190, 2, 1),
                    (date(2026, 6, 10), "1", False): (1, 250, 250, 0, 1),
                    (date(2026, 6, 11), "1", True): (1, 15, -15, 1, 0),
                }
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())


def test_position_errors_outage_concurrent_points_and_isolation(pg_url, monkeypatch):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        r = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        locks = []

        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(404)

        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                col = Collector(pool, r, client, clock=clock, sleep=instant_sleep)
                locks.append(col.lock)
                await col.wait_for_lock()
                await db.save_network(pool, [("1", "1", "Ligne 1", "tram", "#005CA9", "#FFFFFF")], [])
                col._saved_lines = {"1"}

                real_save = db.save_position_errors
                mode = {"state": "down"}

                async def wrapped_save(p, rows):
                    if mode["state"] == "down":
                        raise asyncpg.ConnectionDoesNotExistError("panne simulée")
                    await real_save(p, rows)
                    if mode["state"] == "concurrent":
                        # Des points arrivent pendant l'await, avant le retrait de la file.
                        mode["state"] = "ok"
                        col.record_errors([("1", True, 30.0), ("2", False, 220.0)], BASE)

                monkeypatch.setattr(db, "save_position_errors", wrapped_save)

                # 1. Panne sur position_errors : le cumul reste en mémoire, mais les autres files passent.
                col.record_errors([("1", True, 40.0), ("1", True, -10.0)], BASE)
                col._pending_positions.append(
                    (datetime.fromtimestamp(BASE, UTC), "2001", "T1", "1", 43.61, 3.88, 90, 5.0)
                )
                assert await col.flush_pending() is False
                assert await pool.fetchval("SELECT count(*) FROM positions") == 1
                assert len(col._pending_positions) == 0
                assert await pool.fetchval("SELECT count(*) FROM position_errors") == 0
                assert len(col._pending_errors) == 1

                # 2. Reprise + arrivée de nouveaux points pendant l'await : aucun double compte ni perte.
                mode["state"] = "concurrent"
                assert await col.flush_pending() is True
                # Les deux premiers points sont écrits, les nouveaux attendent le prochain flush.
                row_mid = await pool.fetchrow(
                    "SELECT points, sum_abs_m, sum_m, within_50, over_200 FROM position_errors "
                    "WHERE line_id = '1' AND learned = true"
                )
                assert tuple(row_mid) == (2, 50, 30, 2, 0)
                assert set(col._pending_errors) == {
                    (date(2026, 6, 10), "1", True),
                    (date(2026, 6, 10), "2", False),
                }

                # 3. Flush suivant : écrit uniquement les nouveaux points ; un flush à vide ne double rien.
                assert await col.flush_pending() is True
                assert col._pending_errors == {}
                assert await col.flush_pending() is True

                rows = {
                    (row["line_id"], row["learned"]): (
                        row["points"],
                        row["sum_abs_m"],
                        row["sum_m"],
                        row["within_50"],
                        row["over_200"],
                    )
                    for row in await pool.fetch("SELECT * FROM position_errors")
                }
                assert rows == {
                    ("1", True): (3, 80, 60, 3, 0),
                    ("2", False): (1, 220, 220, 0, 1),
                }

                # 4. Ligne fautive (NUL) mélangée à une ligne valide (même inconnue dans `lines`) :
                # seule la fautive est écartée, la valide est enregistrée.
                col.record_errors([("bad\x00", True, 10.0), ("99", False, 60.0)], BASE)
                assert await col.flush_pending() is True
                assert col._pending_errors == {}
                assert await pool.fetchval(
                    "SELECT points FROM position_errors WHERE line_id = '99' AND learned = false"
                ) == 1
        finally:
            for lk in locks:
                await lk.release()
            await r.aclose()
            await db.close_pool(pool, timeout=2.0)

    run_async(scenario())
