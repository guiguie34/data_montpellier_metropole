import io
import json
import math
import zipfile
from types import SimpleNamespace

import pytest
from google.transit import gtfs_realtime_pb2 as pb

from backend import realtime
from backend.accuracy import FORGET_S, WINDOW_S, Accuracy
from backend.collector import _compute_live_payloads
from backend.context import Context
from backend.crowding import Crowding
from backend.gtfs import load_network
from backend.motion import MAX_EXTRAPOLATION_S, Move, Route, Track
from backend.ridership import Demand, load_ridership

NOW = 1_800_000_000
LINE = [[3.80 + i / 1000, 43.6] for i in range(41)]


def _route(points=LINE, *, closed=False):
    return Route(0, False, Track(points, closed=closed), [])


def _linear_move(route, distance, time, speed):
    """Mouvement simple à vitesse constante (sans rampe) pour tester les écarts exactement."""
    move = Move(route, distance, time, [])
    move.at = lambda t: distance + speed * min(max(t - time, 0), MAX_EXTRAPOLATION_S)
    return move


def test_positive_and_negative_errors():
    route = _route()
    acc = Accuracy()

    acc.follow("T1", _linear_move(route, 100.0, NOW, 10.0), NOW + 5)
    assert acc.recent("T1") == []

    # Prévu à NOW+30 : 100 + 300 = 400 m ; relevé à 369,6 m -> +30,4 m arrondi à +30 m (trop en avant).
    acc.follow("T1", _linear_move(route, 369.6, NOW + 30, 10.0), NOW + 35)
    # Prévu à NOW+60 : 369,6 + 300 = 669,6 m ; relevé à 720,0 m -> -50,4 m arrondi à -50 m (trop en arrière).
    acc.follow("T1", _linear_move(route, 720.0, NOW + 60, 10.0), NOW + 65)

    assert acc.recent("T1") == [[NOW + 30, 30], [NOW + 60, -50]]


def test_identical_reading_replaces_move_without_duplicate_and_older_is_ignored():
    route = _route()
    acc = Accuracy()

    acc.follow("T1", _linear_move(route, 100.0, NOW, 10.0), NOW + 5)
    # Même relevé recalculé avec une vitesse différente : remplace l'ancien sans ajouter de point.
    acc.follow("T1", _linear_move(route, 100.0, NOW, 5.0), NOW + 15)
    assert acc.recent("T1") == []

    # Le relevé suivant compare au second Move (100 + 5*30 = 250 m), pas au premier (400 m).
    acc.follow("T1", _linear_move(route, 240.0, NOW + 30, 5.0), NOW + 35)
    assert acc.recent("T1") == [[NOW + 30, 10]]

    # Un relevé plus ancien arrivé hors ordre est ignoré et n'écrase pas le plus récent.
    acc.follow("T1", _linear_move(route, 150.0, NOW + 10, 5.0), NOW + 40)
    assert acc.recent("T1") == [[NOW + 30, 10]]


def test_the_reading_is_compared_to_what_was_shown_at_its_own_time():
    route = _route()
    acc = Accuracy()
    acc.follow("T1", _linear_move(route, 100.0, NOW, 10.0), NOW + 20)
    # Calculé après l'heure du relevé suivant, avant de le recevoir : ce n'est pas ce qu'on affichait.
    acc.follow("T1", _linear_move(route, 100.0, NOW, 5.0), NOW + 40)
    acc.follow("T1", _linear_move(route, 380.0, NOW + 30, 10.0), NOW + 50)
    assert acc.recent("T1") == [[NOW + 30, 20]]

    # Aucun calcul n'existait encore à l'heure du relevé : rien à comparer.
    acc.follow("T2", _linear_move(route, 100.0, NOW, 10.0), NOW + 40)
    acc.follow("T2", _linear_move(route, 380.0, NOW + 30, 10.0), NOW + 50)
    assert acc.recent("T2") == []


def test_new_errors_are_given_once_with_their_origin():
    route = _route()
    acc = Accuracy()
    first, second = _linear_move(route, 100.0, NOW, 10.0), _linear_move(route, 380.0, NOW + 30, 10.0)
    second.advances = [0.0]
    acc.follow("T1", first, NOW)
    acc.follow("T1", second, NOW + 30)
    acc.follow("T1", _linear_move(route, 700.0, NOW + 60, 10.0), NOW + 60)
    assert acc.take_new() == [("T1", False, 20.0), ("T1", True, -20.0)]
    assert acc.take_new() == []


def test_gap_over_max_extrapolation_adds_no_point():
    route = _route()
    acc = Accuracy()

    acc.follow("T1", _linear_move(route, 100.0, NOW, 10.0), NOW)
    # À la limite exacte (MAX_EXTRAPOLATION_S), le point est enregistré.
    t1 = NOW + MAX_EXTRAPOLATION_S
    acc.follow("T1", _linear_move(route, 100.0 + 10.0 * MAX_EXTRAPOLATION_S - 12.0, t1, 10.0), t1)
    assert acc.recent("T1") == [[t1, 12]]

    # Au-delà de MAX_EXTRAPOLATION_S : aucun point, mais le nouveau Move sert de référence ensuite.
    t2 = t1 + MAX_EXTRAPOLATION_S + 1
    acc.follow("T1", _linear_move(route, 2000.0, t2, 10.0), t2)
    assert acc.recent("T1") == [[t1, 12]]

    t3 = t2 + 30
    acc.follow("T1", _linear_move(route, 2295.0, t3, 10.0), t3)
    assert acc.recent("T1") == [[t1, 12], [t3, 5]]


def test_track_change_adds_no_point():
    route_a = _route()
    route_b = _route()
    acc = Accuracy()

    acc.follow("T1", _linear_move(route_a, 100.0, NOW, 10.0), NOW)
    acc.follow("T1", _linear_move(route_b, 50.0, NOW + 30, 10.0), NOW + 30)
    assert acc.recent("T1") == []

    acc.follow("T1", _linear_move(route_b, 340.0, NOW + 60, 10.0), NOW + 60)
    assert acc.recent("T1") == [[NOW + 60, 10]]


def test_loop_wraps_error_within_half_lap():
    square = [[3.80, 43.60], [3.81, 43.60], [3.81, 43.61], [3.80, 43.61], [3.80, 43.60]]
    route = _route(square, closed=True)
    lap = route.track.lap
    assert lap and lap > 1000
    acc = Accuracy()

    # Prévu juste après le raccord (tour 2 : lap + 25), relevé projeté sur le tour 1 (10) -> +15 m.
    acc.follow("L4", _linear_move(route, lap - 275.0, NOW, 10.0), NOW)
    acc.follow("L4", _linear_move(route, 10.0, NOW + 30, 0.0), NOW + 30)

    # Prévu sur le tour 1 (10), relevé projeté sur le tour 2 (lap + 25) -> -15 m.
    acc.follow("L4", _linear_move(route, lap + 25.0, NOW + 60, 0.0), NOW + 60)

    points = acc.recent("L4")
    assert points == [[NOW + 30, 15], [NOW + 60, -15]]
    assert all(abs(err) <= lap / 2 for _, err in points)


def test_purges_old_points_at_30_min_and_absent_trips_at_10_min():
    route = _route()
    acc = Accuracy()

    acc.follow("T1", _linear_move(route, 0.0, NOW, 10.0), NOW)
    acc.follow("T1", _linear_move(route, 290.0, NOW + 30, 10.0), NOW + 30)
    acc.follow("T2", _linear_move(route, 0.0, NOW, 10.0), NOW)
    acc.follow("T2", _linear_move(route, 280.0, NOW + 30, 10.0), NOW + 30)
    assert acc.recent("T2") == [[NOW + 30, 20]]

    # 10 min + 1 s sans nouvelle de T2 : T2 est oubliée dès que le temps avance.
    later = NOW + 30 + FORGET_S + 1
    acc.follow("T1", _linear_move(route, 500.0, later, 10.0), later)
    assert acc.recent("T2") == []
    assert "T2" not in acc._trips

    # Au-delà de 30 min après le premier point de T1, celui-ci est purgé et seul le récent reste.
    much_later = NOW + 30 + WINDOW_S + 1
    acc.follow("T1", _linear_move(route, 1000.0, much_later - 30, 10.0), much_later - 30)
    acc.follow("T1", _linear_move(route, 1295.0, much_later, 10.0), much_later)
    assert acc.recent("T1") == [[much_later, 5]]


@pytest.mark.parametrize("bad", [math.nan, math.inf, -math.inf])
def test_non_finite_error_is_never_recorded(bad):
    route = _route()
    acc = Accuracy()

    acc.follow("T1", _linear_move(route, 100.0, NOW, 10.0), NOW)
    acc.follow("T1", _linear_move(route, bad, NOW + 30, 10.0), NOW + 30)
    assert acc.recent("T1") == []

    broken_prev = Move(route, 100.0, NOW + 60, [])
    broken_prev.at = lambda _: bad
    acc.follow("T1", broken_prev, NOW + 60)
    acc.follow("T1", _linear_move(route, 200.0, NOW + 90, 10.0), NOW + 90)
    assert acc.recent("T1") == []


def _mini_network():
    files = {
        "routes": "route_id,route_short_name,route_long_name,route_type,route_color,route_text_color\n"
        "1,1,A - C,0,005CA9,FFFFFF\n",
        "trips": "route_id,service_id,trip_id,trip_headsign,direction_id\n1,S,T1,C,0\n",
        "stops": "stop_id,stop_name,stop_lat,stop_lon\n"
        "A,A,43.6,3.80\nB,B,43.6,3.82\nC,C,43.6,3.84\n",
        "stop_times": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
        "T1,08:00:00,08:00:00,A,1\nT1,08:05:00,08:05:00,B,2\nT1,08:10:00,08:10:00,C,3\n",
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        for name, content in files.items():
            archive.writestr(f"{name}.txt", content)
    track = {
        "features": [
            {
                "properties": {"num_exploitation": 1},
                "geometry": {"type": "LineString", "coordinates": LINE},
            }
        ]
    }
    return load_network(buf.getvalue(), json.dumps(track).encode())


def _feed(lon, ts, speed=10.0):
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    feed.header.timestamp = ts
    v = feed.entity.add(id="2001").vehicle
    v.vehicle.id, v.trip.trip_id, v.trip.route_id = "2001", "T1", "1"
    v.position.latitude, v.position.longitude, v.position.speed = 43.6, lon, speed
    v.timestamp = ts
    return feed


def _updates(base):
    tu = pb.TripUpdate()
    tu.trip.trip_id, tu.trip.route_id = "T1", "1"
    for stop_id, offset in (("A", -30), ("B", 160), ("C", 360)):
        s = tu.stop_time_update.add(stop_id=stop_id)
        s.arrival.time = s.departure.time = base + offset
    return {"T1": tu}


def test_realtime_vehicles_follows_two_successive_readings_after_waits(monkeypatch):
    net = _mini_network()
    updates = _updates(NOW)
    acc = Accuracy()

    # Vérifie que follow est appelé APRÈS give_way et take_turns.
    order = []
    real_give_way = realtime.give_way
    real_take_turns = realtime.take_turns
    real_follow = acc.follow

    def spy_give_way(moves, now):
        order.append("give_way")
        return real_give_way(moves, now)

    def spy_take_turns(moves, now):
        order.append("take_turns")
        return real_take_turns(moves, now)

    def spy_follow(trip, move, now):
        order.append("follow")
        return real_follow(trip, move, now)

    monkeypatch.setattr(realtime, "give_way", spy_give_way)
    monkeypatch.setattr(realtime, "take_turns", spy_take_turns)
    acc.follow = spy_follow

    # Sans le paramètre accuracy, rien ne change.
    v_plain = realtime.vehicles(_feed(3.805, NOW - 5), updates, net, NOW)
    assert len(v_plain) == 1 and v_plain[0]["motion"] is not None

    order.clear()
    realtime.vehicles(_feed(3.805, NOW - 5), updates, net, NOW, accuracy=acc)
    assert order == ["give_way", "take_turns", "follow"]
    assert acc.recent("T1") == []

    # Second relevé 30 s plus tard : le tram n'a pas avancé -> la prévision était trop en avant (> 0).
    realtime.vehicles(_feed(3.805, NOW + 25), updates, net, NOW + 30, accuracy=acc)
    points = acc.recent("T1")
    assert len(points) == 1
    assert points[0][0] == NOW + 25
    assert points[0][1] > 50


def test_broken_accuracy_never_prevents_live_payloads():
    net = _mini_network()
    updates = _updates(NOW)
    feed = _feed(3.805, NOW - 5)

    class BrokenAccuracy:
        def follow(self, trip, move, now):
            raise RuntimeError("follow cassé")

        def recent(self, trip):
            raise RuntimeError("recent cassé")

    crowding = Crowding(Demand(load_ridership(), Context()))
    vehicles_payload, departures_map, trips_map = _compute_live_payloads(
        crowding,
        Context(),
        net,
        feed,
        updates,
        vehicles_fresh=True,
        updates_fresh=True,
        now=NOW,
        accuracy=BrokenAccuracy(),
    )
    assert vehicles_payload is not None and len(vehicles_payload["vehicles"]) == 1
    assert vehicles_payload["vehicles"][0]["motion"] is not None
    assert departures_map is not None
    assert trips_map is not None and "stops" in trips_map["T1"]
    assert "accuracy" not in trips_map["T1"]
