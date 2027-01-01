import asyncio
import math
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import numpy as np
import pytest
from google.transit import gtfs_realtime_pb2 as pb

from backend import db, motion
from backend.collector import Collector
from backend.habits import BUS, Habits, learn, project_all, track_key
from backend.motion import Move, Track
from backend.realtime import movement
from tests.test_punctuality import _fresh_pool, pg_url  # noqa: F401

M = 1 / 80_527  # degrés de longitude pour un mètre à cette latitude
LINE = [[3.80 + i / 1000, 43.6] for i in range(41)]
ROUTE = SimpleNamespace(path_index=0, backwards=False, track=Track(LINE), stops=[("A", 0)])
ROUTES = {f"T{i}": ("1", ROUTE) for i in range(40)}
KEY = track_key("1", ROUTE)


def ride(trip_id, places, start=0):
    """places : [(secondes, mètres, vitesse)]"""
    return [(trip_id, "2001", start + t, 43.6, 3.80 + m * M, v) for t, m, v in places]


def passing(count=20):
    """Des trams roulent à 10 m/s ; d'autres, au même endroit, attendent 30 s puis repartent."""
    rolling = [(t, 100 + 10 * t, 10) for t in range(0, 91, 10)]
    waiting = [(t, 100 + max(0, t - 30) * 10, 0 if t < 30 else 10) for t in range(0, 91, 10)]
    return [
        row
        for i in range(count)
        for row in ride(f"T{i}", rolling if i % 2 else waiting, start=1000 * i)
    ]


def learned(rows):
    return Habits([learn(sorted(rows), ROUTES)])


def test_projection_matches_the_reference_even_on_a_loop():
    square = [[3.80, 43.60], [3.81, 43.60], [3.81, 43.61], [3.80, 43.61], [3.80, 43.60]]
    for track in (Track(LINE), Track(square, closed=True)):
        places = np.array([[43.6001, 3.8051], [43.605, 3.8101], [43.6, 3.80], [43.7, 3.9]])
        expected = [[d for d, _ in track.project(lat, lon, 60)] for lat, lon in places]
        for found, wanted in zip(project_all(track, places), expected):
            assert found == pytest.approx(wanted, abs=0.5)


def test_same_place_but_different_speed_gives_a_different_future():
    habits = learned(passing(40))
    rolling, waiting = (habits.advances(KEY, 100, speed, 0) for speed in (10, 0))
    assert rolling[6] == pytest.approx(300, abs=25)  # après 30 s
    assert waiting[6] < 30
    assert waiting[12] == pytest.approx(300, abs=40)
    assert rolling == sorted(rolling) and rolling[0] == 0


def test_nothing_is_guessed_without_similar_trams():
    habits = learned(passing(40))
    assert habits.advances(("2", 0, False, 1), 100, 10, 0) is None  # voie inconnue
    assert habits.advances(KEY, 2500, 10, 0) is None  # jamais vu à cet endroit
    assert not learned([]) and not learned(ride("inconnue", [(0, 0, 5), (30, 300, 5)]))
    assert learned(passing(2)).advances(KEY, 5000, 10, 0) is None


def test_positions_off_the_track_or_going_back_are_not_learned():
    off = [("T0", "2001", t, 43.7, 3.81, 5) for t in range(0, 60, 10)]
    assert not learned(off)
    back = ride("T1", [(0, 1500, 5), (10, 200, 5), (20, 300, 5)])
    rows = learn(sorted(back), ROUTES)[KEY]
    assert len(rows) == 1 and rows[0][4] == pytest.approx(100, abs=1)


def test_still_time_grows_until_the_tram_moves():
    habits = Habits()
    assert [habits.still("T", 100, 0), habits.still("T", 104, 30), habits.still("T", 200, 60)] == [0, 30, 0]
    habits.forget_others({"autre"})
    assert habits.still("T", 200, 90) == 0


def test_both_laps_of_a_loop_share_their_examples():
    square = [[3.80, 43.60], [3.81, 43.60], [3.81, 43.61], [3.80, 43.61], [3.80, 43.60]]
    loop = SimpleNamespace(path_index=0, backwards=False, track=Track(square, closed=True), stops=[("A", 0)])
    track, key = loop.track, track_key("4", loop)
    rows = []
    for i in range(20):  # à 10 m/s, de part et d'autre du raccord
        for t in range(0, 121, 10):
            lon, lat = track.point(track.lap - 300 + 10 * t)
            rows.append((f"T{i}", "2001", 1000 * i + t, lat, lon, 10))
    habits = Habits([learn(sorted(rows), {f"T{i}": ("4", loop) for i in range(20)})])
    for distance in (200, track.lap - 200, track.lap - 1, track.lap + 1):
        first, second = (habits.advances(key, track.place(d), 10, 0) for d in (distance, distance + track.lap))
        assert first == pytest.approx(second, abs=0.1) and first[2] == pytest.approx(100, abs=2)


def test_move_follows_the_learned_advance():
    move = Move(ROUTE, 100, 1000, [(1000, 1060, 100, 900, False, True)])
    assert move.sample(1000)["learned"] is False
    move.advances = [10.0 * i for i in range(motion.MAX_EXTRAPOLATION_S // motion.STEP_S + 1)]
    assert [move.at(t) for t in (990, 1000, 1007.5, 1090, 2000)] == [100, 100, 115, 280, 280]
    assert move.sample(1000)["learned"] is True


def test_collector_learns_from_the_last_days_and_keeps_working_without(pg_url):
    async def scenario():
        pool = await _fresh_pool(pg_url)
        try:
            async with httpx.AsyncClient() as client:
                now = datetime(2027, 1, 12, 5, 0, tzinfo=timezone.utc)
                col = Collector(pool=pool, redis=None, client=client, clock=now.timestamp)
                assert await col.wait_for_lock()
                await db.ensure_partitions(pool, now.date())
                await pool.execute(
                    "INSERT INTO lines (id, name, mode) VALUES ('1', '1', 'tram')"
                )
                hours = now.timestamp() - 3 * 3600
                rows = passing(8)
                old = ride("T39", [(0, 100, 10), (30, 400, 10)])
                for back, seen in ((0, rows), (7, old), (8, old)):  # le huitième jour est trop ancien
                    await db.ensure_partitions(pool, now.date() - timedelta(days=back))
                    start = hours - back * 86400
                    await db.save_positions(
                        pool,
                        [
                            (datetime.fromtimestamp(start + t, timezone.utc), v, trip, "1", lat, lon, None, speed)
                            for trip, v, t, lat, lon, speed in seen
                        ],
                    )
                await db.save_positions(
                    pool,
                    [
                        (datetime.fromtimestamp(hours + t, timezone.utc), "bus", trip, "6", lat, lon, None, speed)
                        for trip, _, t, lat, lon, speed in ride("B0", [(0, 100, 10), (30, 400, 10)])
                    ],
                )
                await col.run_habits()  # pas encore de réseau
                assert col.habits is None
                col.network = SimpleNamespace(
                    trips={
                        **{
                            trip: SimpleNamespace(line_id=line, route=route, road=None)
                            for trip, (line, route) in ROUTES.items()
                        },
                        "B0": SimpleNamespace(line_id="6", route=None, road=ROUTE),
                    }
                )
                await col.run_habits()
                bus_key = track_key("6", ROUTE)
                assert set(col.habits.tracks) == {KEY, bus_key}
                assert col.habits.tracks[bus_key].shape[1] == 1
                assert len(col.habits) == len(learned(rows)) + 2
                assert col.habits.advances(KEY, 100, 10, 0)[6] > 150

                known = col.habits
                await pool.execute("ALTER TABLE positions RENAME TO positions_perdue")
                await col.run_habits()
                assert col.habits is known  # une panne ne fait pas oublier ce qui était appris
                done = await pool.fetch("SELECT ok FROM job_runs WHERE job = 'allures' ORDER BY id")
                assert [r["ok"] for r in done] == [False, True, False]
                await col.lock.release()
        finally:
            await pool.close()

    asyncio.run(scenario())


def test_unreadable_speed_is_left_to_the_forecast():
    habits = learned(passing(40))
    assert habits.advances(KEY, 100, 10, 0) is not None
    for speed in (math.nan, math.inf):
        assert habits.advances(KEY, 100, speed, 0) is None


def test_impossible_jumps_are_not_learned():
    jumps = [
        row
        for i in range(40)
        for row in ride(f"T{i}", [(0, 100, 10), (10, 2600, 10)], start=100_000 + 1000 * i)
    ]
    assert not learned(jumps)
    expected = learned(passing(40)).advances(KEY, 100, 10, 0)
    assert learned(passing(40) + jumps).advances(KEY, 100, 10, 0) == expected


def test_a_tram_held_for_long_stays_until_it_moves():
    network = SimpleNamespace(trips={"T0": SimpleNamespace(line_id="1", route=ROUTE, road=None)})
    habits = learned(passing(40))

    def seen(time, meters, speed=0):
        vehicle = pb.VehiclePosition(timestamp=time)
        vehicle.trip.trip_id = "T0"
        vehicle.position.latitude, vehicle.position.longitude = 43.6, 3.80 + meters * M
        vehicle.position.speed = speed
        return movement(vehicle, pb.TripUpdate(), network, None, habits)

    assert not seen(1000, 100).is_held
    assert not seen(1060, 100).is_held  # un arrêt encore ordinaire
    held = seen(1120, 100)
    assert held.at(1200) == held.distance
    assert (held.sample(1130)["held"], held.sample(1130)["learned"]) == (True, False)
    assert not seen(1150, 105, speed=4).is_held  # il repart
    assert not seen(1180, 300).is_held
    habits.forget_others(set())
    assert not [seen(time, 5) for time in (2000, 2200)][1].is_held  # terminus de départ


def test_an_unexpected_error_only_costs_the_learned_advance(caplog):
    network = SimpleNamespace(trips={"T0": SimpleNamespace(line_id="1", route=ROUTE, road=None)})
    vehicle = pb.VehiclePosition(timestamp=1000)
    vehicle.trip.trip_id = "T0"
    vehicle.position.latitude, vehicle.position.longitude = 43.6, 3.81
    habits = learned(passing(40))
    habits.tracks[KEY] = habits.tracks[KEY][:3]  # colonnes manquantes
    for _ in range(3):
        move = movement(vehicle, pb.TripUpdate(), network, None, habits)
        assert move is not None and move.advances is None
    assert caplog.text.count("Allure apprise inutilisable") == 1


def test_a_bus_is_compared_with_passages_seen_further_away():
    """Un bus passe moins souvent qu'un tram : à 100 m du dernier exemple, il en tire encore parti."""
    habits = learned([row for i in range(40) for row in ride(f"T{i}", [(0, 200, 10), (30, 500, 10)], 1000 * i)])
    assert habits.advances(KEY, 100, 10, 0) is None
    assert habits.advances(KEY, 100, 10, 0, BUS)[6] == pytest.approx(300, abs=5)
    network = SimpleNamespace(
        trips={
            "tram": SimpleNamespace(line_id="1", route=ROUTE, road=None),
            "bus": SimpleNamespace(line_id="1", route=None, road=ROUTE),
            "sans tracé": SimpleNamespace(line_id="1", route=None, road=None),
        }
    )
    moves = {}
    for trip in network.trips:
        vehicle = pb.VehiclePosition(timestamp=1000)
        vehicle.trip.trip_id = trip
        vehicle.position.latitude, vehicle.position.longitude = 43.6, 3.80 + 100 * M
        vehicle.position.speed = 10
        moves[trip] = movement(vehicle, pb.TripUpdate(), network, None, habits)
    assert moves["tram"].advances is None
    assert moves["bus"].advances is not None
    assert moves["sans tracé"] is None
