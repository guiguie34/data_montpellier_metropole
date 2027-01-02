"""Une donnée externe anormale ne doit ni arrêter le direct, ni remplacer la dernière bonne copie."""

import asyncio
import json
import time
from datetime import date, datetime, timezone
from types import SimpleNamespace as Obj

import asyncpg
import fakeredis
import httpx
import pytest

from backend import context as ctx
from backend import db, events as ev, jobs, live, realtime, sources
from backend.catalog import JOBS
from backend.collector import Collector
from backend.gtfs import check_tracks, color, load_network
from backend.history import PassageTracker
from backend.motion import Track
from backend.relief import geometry
from test_collector import (  # noqa: F401  (pg_url est une fixture)
    BASE,
    FakeClock,
    _fresh_pool,
    instant_sleep,
    make_empty_tracks,
    make_gtfs,
    make_tram_track,
    make_trip_update_pb,
    make_vehicle_pb,
    pg_url,
    run_async,
)
from test_events import HALLS, STATIONS, at, tourism

UTC = timezone.utc
FAR = "9999-12-31T23:30:00"
GTFS = make_gtfs()  # une seule fois : l'archive contient l'heure de sa création


def show(title="Concert", timings=None, place="ZENITH SUD"):
    timings = timings or [("2027-01-12T20:00:00+01:00", "2027-01-12T22:00:00+01:00")]
    return {
        "title_fr": title,
        "location_name": place,
        "timings": json.dumps([{"begin": a, "end": b} for a, b in timings]),
    }


def agenda(*records):
    return ev.parse_agenda(json.dumps({"results": records}).encode(), HALLS, STATIONS, at(12))


def match(when="2027-01-12T15:00:00", key="1"):
    return {"idEvent": key, "idVenue": "2", "idHomeTeam": "7", "strTimestamp": when, "strHomeTeam": "Montpellier",
            "strAwayTeam": "Bayonne", "strSport": "Rugby"}


GROUND = {"name": "Stade Yves-du-Manoir", "lat": 43.593, "lon": 3.8497, "capacity": 14700.0, "aliases": []}


# ---------- Événements ----------


def test_only_the_next_days_of_a_show_are_kept():
    far = ("9999-12-31T23:00:00+00:00", "9999-12-31T23:30:00+00:00")
    near = ("2027-01-12T20:00:00+01:00", "2027-01-12T22:00:00+01:00")
    old = ("2020-01-12T20:00:00+01:00", "2020-01-12T22:00:00+01:00")
    assert [e.start for e in agenda(show(timings=[far, near, old]))] == [at(20)]


def test_one_malformed_show_does_not_lose_the_others():
    broken = [{}, show() | {"timings": "{"}, show() | {"timings": '[{"begin": "demain"}]'}]
    assert [e.title for e in agenda(*broken, show("Récital"))] == ["Récital"]
    with pytest.raises(ValueError):  # rien de lisible : la copie précédente doit rester
        ev.valid_shows(broken)


def test_titles_are_safe_to_store():
    [event] = agenda(show("Con\x00cert\n" + "x" * 5000))
    assert "\x00" not in event.title and event.title.startswith("Concert x") and len(event.title) <= ev.MAX_TITLE


def test_an_absurd_date_only_hides_its_own_event():
    context = ctx.Context()
    good = ev.Event("Concert", "Zénith Sud", ("corum",), 500, at(20), at(22))
    bad = ev.Event("An 9999", "Zénith Sud", ("corum",), 500, *[datetime(9999, 12, 31, 23, 30, tzinfo=UTC).timestamp()] * 2)
    context.events = [bad, good]
    assert [e["title"] for e in context.current_events(Obj(trips={}), at(19))] == ["Concert"]


def test_matches_ignore_unreadable_rows():
    rows = [
        {"match": match(FAR), "ground": GROUND},
        {"match": match("bientôt"), "ground": GROUND},
        {"match": match(), "ground": GROUND | {"name": None}},
        {"match": match(), "ground": GROUND},
    ]
    assert [e.start for e in jobs.match_events(rows, HALLS, STATIONS, at(12))] == [at(16)]


def test_bad_matches_are_neither_stored_nor_kept():
    venue = {"strVenue": "Stade", "strVenueAlternate": ",".join(f"nom {i}" for i in range(5000)),
             "intCapacity": "14700", "strMap": "43.593, 3.849"}

    def answer(request):
        if "searchteams" in str(request.url):
            return httpx.Response(200, json={"teams": [{"idTeam": "7"}]})
        if "eventsnext" in str(request.url):
            nameless = match(key="4") | {"idVenue": "9"}
            return httpx.Response(200, json={"events": [match(FAR, "2"), match("?", "3"), nameless, match(key="1")]})
        ground = venue | {"strVenue": None} if request.url.params["id"] == "9" else venue
        return httpx.Response(200, json={"venues": [ground]})

    async def scenario():
        previous = [{"match": match(when, key), "ground": GROUND} for when, key in ((FAR, "8"), ("?", "9"))]
        async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as client:
            return await jobs.fetch_matches(
                client, previous, clubs=("MHR",), sleep=instant_sleep, clock=lambda: at(12)
            )

    [row] = run_async(scenario())
    assert row["match"]["idEvent"] == "1" and len(row["ground"]["aliases"]) == ev.MAX_ALIASES


def test_a_huge_run_of_spaces_does_not_freeze_the_reading():
    text = "20 stands de 1h" + " " * 200_000 + "x"
    started = time.perf_counter()
    assert ev.opening(text, default=None) is None
    row = ("Foire", "schema.org/Event", "43.6137", "3.8820", "RUE FOCH", "34000#Montpellier",
           "2027-01-12<->2027-01-12", text)
    assert ev.parse_tourism(tourism(row))[0]["stands"] == 20
    assert time.perf_counter() - started < 2
    assert ev.opening("de 9h30 à 18 h 15") == (9.5, 18.25)
    assert ev.opening("de 9 h - 18h") == (9, 18)


def test_one_bad_fair_does_not_lose_the_others():
    good = ("Foire", "schema.org/Event", "43.6137", "3.8820", "RUE FOCH", "34000#Montpellier",
            "2027-01-12<->2027-01-12", "90 chalets")
    three = (*good[:6], "2027-01-12<->2027-01-12<->2027-01-13", good[7])
    nowhere = (*good[:2], "nord", *good[3:])
    records = ev.parse_tourism(tourism(three, nowhere, good))
    records.append(records[0] | {"periods": [["a", "b", "c"]]})  # copie enregistrée par une ancienne version
    assert len(ev.fairs(records, STATIONS, date(2027, 1, 12), days=1)) == 1
    with pytest.raises(ValueError):
        ev.parse_tourism(["Nom,Autre", "a,b"])


def test_events_stay_few_and_fast_to_merge():
    many = [ev.Event("F", f"lieu {i}", (), i, 0, 1) for i in range(20_000)]
    started = time.perf_counter()
    merged = ev.merge_events(many)
    assert time.perf_counter() - started < 2
    assert len(merged) == ev.MAX_EVENTS and min(e.crowd for e in merged) == 20_000 - ev.MAX_EVENTS


def test_absurd_capacities_are_ignored():
    assert [ev.plausible_capacity(v) for v in ("14700", "1e12", "-5", "nan", None)] == [14700, None, None, None, None]


# ---------- Flux TaM et SNCF ----------


def test_absurd_times_never_enter_the_history():
    feed = realtime.parse_feed(make_trip_update_pb(BASE, [{"trip_id": "T1", "stops": [
        {"stop_id": "s1", "dep": -(10**15)},
        {"stop_id": "s2", "dep": 10**17},
        {"stop_id": "s3", "dep": BASE - 200, "delay": 2_000_000_000},
        {"stop_id": "s4", "dep": BASE - 200, "delay": 60},
    ]}]))
    realtime.drop_absurd_times(feed, BASE)
    rows = PassageTracker({}).update(realtime.index_trip_updates(feed), BASE)
    assert [(r[2], r[3] is None) for r in rows] == [("s3", True), ("s4", False)]


def test_a_blocked_tracker_recovers_from_its_saved_state():
    good = ["T1", "s1", BASE - 200, None, False, BASE]
    tracker = PassageTracker({"T2": 10**18})
    tracker.restore({"pending": [good, ["T1", "s2", -(10**15), None, False, BASE]]})
    assert [r[2] for r in tracker.update({}, BASE)] == ["s1"]
    # Même une course dont l'heure de départ est absurde ne reste pas coincée.
    tracker.restore({"pending": [["T2", "s1", BASE - 200, None, False, BASE]]})
    assert tracker.update({}, BASE) == [] and tracker.dump()["pending"] == []


def test_a_train_keeps_its_planned_time_when_the_real_one_is_absurd():
    feed = realtime.pb.FeedMessage()
    update = feed.entity.add(id="1").trip_update
    update.trip.trip_id = "A"
    stop = update.stop_time_update.add(stop_id="X-87")
    stop.arrival.time = 10**17
    stop.departure.delay = 120
    [train] = ctx.apply_delays([ctx.Train("A", "87", BASE, BASE + 60, 1)], feed, realtime.CANCELED)
    assert (train.arrival, train.departure) == (BASE, BASE + 180)


def test_a_vehicle_without_a_real_position_is_skipped():
    network = load_network(GTFS, make_tram_track())
    nan = float("nan")
    feed = realtime.parse_feed(make_vehicle_pb(BASE, [
        {"id": "1", "trip_id": "T1", "bearing": nan}, {"id": "2", "trip_id": "T1", "lat": nan}, {"id": "3", "trip_id": "T1"},
    ]))
    assert [(v["id"], v["bearing"]) for v in realtime.vehicles(feed, {}, network, BASE)] == [("1", None), ("3", 90)]


# ---------- Réseau ----------


def test_only_real_colours_reach_the_pages():
    assert [color(v, "555555") for v in ("005CA9", "fff url(https://exemple.test/x)", "fff;position:fixed", "", None)] == [
        "#005CA9", "#555555", "#555555", "#555555", "#555555"
    ]


def test_unusable_tracks_are_refused():
    check_tracks(make_tram_track())
    check_tracks(make_empty_tracks())
    for bad in (b"{}", b"[]", b"<html>", make_tram_track().replace(b"3.82,", b"NaN,")):
        with pytest.raises(Exception):
            check_tracks(bad)
    with pytest.raises(ValueError):
        check_tracks(make_empty_tracks(), make_tram_track())


def test_a_stop_past_the_end_of_the_track_is_brought_back():
    track = Track([[3.80, 43.6], [3.81, 43.6]])
    assert geometry(Obj(track=track), 0, track.length + 0.5)[-1] == [3.81, 43.6]


# ---------- Collecteur ----------


def without(gtfs: bytes, name: str) -> bytes:
    import io
    import zipfile

    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(gtfs)) as source, zipfile.ZipFile(out, "w") as target:
        for info in source.infolist():
            if info.filename != name:
                target.writestr(info.filename, source.read(info))
    return out.getvalue()


def with_collector(pg_url, answers, scenario, documents=()):  # noqa: F811
    async def run():
        pool = await _fresh_pool(pg_url)
        redis = fakeredis.FakeAsyncRedis(decode_responses=True)
        clock = FakeClock(float(BASE))
        for name, body in documents:
            await db.save_document(pool, name, body, None, datetime.fromtimestamp(BASE - 60, UTC))

        def handler(request):
            content = answers.get(str(request.url))
            return httpx.Response(200, content=content) if content is not None else httpx.Response(404)

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            col = Collector(pool, redis, client, clock=clock, sleep=instant_sleep)
            try:
                assert await col.wait_for_lock()
                await scenario(col, pool, redis, clock)
            finally:
                await col.lock.release()
                await redis.aclose()
                await db.close_pool(pool, timeout=2.0)

    run_async(run())


def tracks(tram=None):
    return {
        sources.TRAM_TRACKS_URL: tram or make_tram_track(),
        sources.BUS_TRACKS_URL: make_empty_tracks(),
        sources.BUSTRAM_TRACKS_URL: make_empty_tracks(),
    }


def test_bad_tracks_never_replace_the_good_copy(pg_url):  # noqa: F811
    answers = {sources.GTFS_URL: GTFS, **tracks()}

    async def scenario(col, pool, redis, clock):
        assert await col.bootstrap()
        answers[sources.TRAM_TRACKS_URL] = b"{}"
        await col.run_tracks()
        assert (await db.load_document(pool, "tram.json"))[0] == make_tram_track() == col.tracks["tram.json"]

    with_collector(pg_url, answers, scenario)


def test_a_paused_source_is_not_downloaded_at_startup(pg_url):  # noqa: F811
    asked = []

    class Answers(dict):
        def get(self, url):
            asked.append(url)
            return super().get(url)

    async def scenario(col, pool, redis, clock):
        await db.save_catalog(pool, JOBS)
        await pool.execute("UPDATE jobs SET paused = true WHERE name IN ('tam-gtfs', 'traces')")
        # Sans copie, il faut bien la télécharger : le site ne peut pas démarrer sans réseau.
        assert await col.bootstrap()
        assert set(asked) == {sources.GTFS_URL, *tracks()}

        asked.clear()
        clock.advance(8 * 86_400)
        assert await col.bootstrap() and col.network.lines
        assert asked == []

        await pool.execute("UPDATE jobs SET paused = false")
        assert await col.bootstrap()
        assert set(asked) == {sources.GTFS_URL, *tracks()}

    with_collector(pg_url, Answers({sources.GTFS_URL: GTFS, **tracks()}), scenario)


def test_startup_repairs_bad_stored_tracks_and_gtfs(pg_url):  # noqa: F811
    async def scenario(col, pool, redis, clock):
        assert await col.bootstrap()
        assert (await db.load_document(pool, "tram.json"))[0] == make_tram_track()
        assert (await db.load_document(pool, "gtfs.zip"))[0] == GTFS

    stored = [("tram.json", b"{}"), ("gtfs.zip", b"pas un zip")]
    with_collector(pg_url, {sources.GTFS_URL: GTFS, **tracks()}, scenario, stored)


def test_startup_does_without_tracks_that_break_the_network(pg_url, monkeypatch):  # noqa: F811
    from backend import collector

    def fragile(gtfs, tram=None, bus=None, **kwargs):
        if tram:
            raise IndexError
        return load_network(gtfs)

    monkeypatch.setattr(collector, "load_network", fragile)

    async def scenario(col, pool, redis, clock):
        assert await col.bootstrap() and len(col.network.lines) == 2

    with_collector(pg_url, tracks(), scenario, [("gtfs.zip", GTFS)])


def test_an_incomplete_gtfs_is_refused_and_never_stops_the_live_view(pg_url):  # noqa: F811
    partial = without(GTFS, "calendar_dates.txt")
    answers = {
        sources.GTFS_URL: partial,
        **tracks(),
        sources.VEHICLES_URL: make_vehicle_pb(BASE, [{"id": "2001", "trip_id": "T1"}]),
        sources.TRIP_UPDATES_URL: make_trip_update_pb(BASE, []),
    }

    async def scenario(col, pool, redis, clock):
        # Copie déjà enregistrée par une ancienne version : le démarrage aboutit, l'historique aussi.
        assert await col.bootstrap()
        await col.tick_live()
        assert len((await live.get(redis, "live:vehicles"))["vehicles"]) == 1
        assert await pool.fetchval("SELECT count(*) FROM positions") == 1
        # Une bonne archive est reprise, puis une mauvaise ne la remplace plus.
        answers[sources.GTFS_URL] = GTFS
        await col.run_tam_gtfs()
        answers[sources.GTFS_URL] = partial
        await col.run_tam_gtfs()
        assert (await db.load_document(pool, "gtfs.zip"))[0] == GTFS
        assert await db.load_document(pool, "timetable") is not None

    with_collector(pg_url, answers, scenario, [("gtfs.zip", partial)])


def test_absurd_or_refused_values_do_not_stop_the_live_view_nor_the_history(pg_url):  # noqa: F811
    stops = [
        {"stop_id": "s1", "dep": -(10**15)},
        {"stop_id": "s2\x00", "dep": BASE - 200},
        {"stop_id": "s3", "dep": BASE - 200},
        {"stop_id": "s4", "dep": BASE + 300},
    ]
    answers = {
        sources.GTFS_URL: GTFS,
        **tracks(),
        sources.VEHICLES_URL: make_vehicle_pb(
            BASE, [{"id": "20\x0001", "trip_id": "T1"}, {"id": "2002", "trip_id": "T1"}]
        ),
        sources.TRIP_UPDATES_URL: make_trip_update_pb(BASE, [{"trip_id": "T1", "stops": stops}]),
    }

    async def scenario(col, pool, redis, clock):
        assert await col.bootstrap()
        await col.tick_live()
        assert await live.get(redis, "live:vehicles") is not None
        assert await live.get_field(redis, "live:trips", "T1") is not None
        assert [r["stop_id"] for r in await pool.fetch("SELECT stop_id FROM passages")] == ["s3"]
        assert [r["vehicle_id"] for r in await pool.fetch("SELECT vehicle_id FROM positions")] == ["2002"]
        assert not col._pending_passages and not col._pending_positions and not col._pending_trips

    with_collector(pg_url, answers, scenario)


def test_history_failure_does_not_stop_the_live_view(pg_url):  # noqa: F811
    answers = {
        sources.GTFS_URL: GTFS,
        **tracks(),
        sources.VEHICLES_URL: make_vehicle_pb(BASE, [{"id": "2001", "trip_id": "T1"}]),
        sources.TRIP_UPDATES_URL: make_trip_update_pb(BASE, []),
    }

    async def scenario(col, pool, redis, clock):
        assert await col.bootstrap()

        def broken(*args):
            raise RuntimeError

        col.tracker.update = broken
        await col.tick_live()
        assert await live.get(redis, "live:vehicles") is not None

    with_collector(pg_url, answers, scenario)


def test_position_errors_go_from_the_live_view_to_the_database_once(pg_url):  # noqa: F811
    updates = make_trip_update_pb(BASE, [{"trip_id": "T1", "stops": [{"stop_id": "s1", "dep": BASE + 120}]}])
    answers = {
        sources.GTFS_URL: GTFS,
        **tracks(),
        sources.VEHICLES_URL: make_vehicle_pb(BASE, [{"id": "2001", "trip_id": "T1"}]),
        sources.TRIP_UPDATES_URL: updates,
    }

    async def scenario(col, pool, redis, clock):
        assert await col.bootstrap()
        await col.tick_live()
        assert await pool.fetchval("SELECT count(*) FROM position_errors") == 0
        # Le second relevé, puis le même encore : un seul écart enregistré.
        answers[sources.VEHICLES_URL] = make_vehicle_pb(BASE + 30, [{"id": "2001", "trip_id": "T1"}])
        for later in (30, 60):
            clock.now = BASE + later
            await col.tick_live()
        [row] = await pool.fetch("SELECT * FROM position_errors")
        [[_, error]] = (await live.get_field(redis, "live:trips", "T1"))["accuracy"]
        assert (row["line_id"], row["learned"], row["points"], row["sum_m"]) == ("1", False, 1, error)

    with_collector(pg_url, answers, scenario)


def test_accuracy_failure_does_not_stop_the_live_view(pg_url):  # noqa: F811
    answers = {
        sources.GTFS_URL: GTFS,
        **tracks(),
        sources.VEHICLES_URL: make_vehicle_pb(BASE, [{"id": "2001", "trip_id": "T1"}]),
        sources.TRIP_UPDATES_URL: make_trip_update_pb(
            BASE, [{"trip_id": "T1", "stops": [{"stop_id": "s1", "dep": BASE + 120}]}]
        ),
    }

    async def scenario(col, pool, redis, clock):
        assert await col.bootstrap()

        def broken(*args):
            raise RuntimeError("précision en panne")

        col.accuracy.follow = broken
        await col.tick_live()
        assert await live.get(redis, "live:vehicles") is not None
        assert await live.get_field(redis, "live:trips", "T1") is not None

    with_collector(pg_url, answers, scenario)


def test_only_a_refused_value_is_dropped_not_an_outage():
    saved = []

    async def scenario():
        col = Collector(None, None, None, ridership=Obj(trips={}))

        async def save(rows):
            if "mauvaise" in rows:
                raise asyncpg.CharacterNotInRepertoireError("NUL")
            saved.extend(rows)

        await col._save_rows("essai", save, ["a", "b", "mauvaise", "c", "d"])

        async def down(rows):
            raise ConnectionResetError

        with pytest.raises(ConnectionResetError):
            await col._save_rows("essai", down, ["a", "b"])

    asyncio.run(scenario())
    assert saved == ["a", "b", "c", "d"]
