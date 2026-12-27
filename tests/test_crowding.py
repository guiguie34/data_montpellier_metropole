import json
from datetime import datetime
from types import SimpleNamespace as Obj

import pytest
from google.transit import gtfs_realtime_pb2 as pb

from backend.context import Context
from backend.crowding import CRUSH, Crowding, Lengths, capacity, complete, level, match_times, simulate
from backend.events import Event
from backend.realtime import event_time
from backend.ridership import PARIS, Demand, Ridership

NOW = datetime(2027, 1, 12, 17, 45, tzinfo=PARIS).timestamp()
STOPS = ["a", "b", "c"]


def route(stops):
    return Obj(stops=[(s, i * 500) for i, s in enumerate(stops)])


ROUTE, SHORT = route(STOPS), route(["a", "b"])
TRIPS = {
    **{t: Obj(line_id="1", route=ROUTE, headsign="C", block=None) for t in ("t1", "t2", "t3")},
    "short": Obj(line_id="1", route=SHORT, headsign="B", block=None),
}
NETWORK = Obj(trips=TRIPS, stop_names={"a": "Arrêt A", "b": "Arrêt B", "c": "Arrêt C"})
STATION = Obj(stop_ids=["a"])


def purposes(work):
    return [work, *[[0] * 10] * 3]


def crowding(per_minute=10, target="arretc"):
    pairs = [["arreta", target, purposes([per_minute * 90] * 10)]]
    return Crowding(Demand(Ridership({"school_holidays": [], "trips": {"1": pairs}})))


def updates(**trips):
    result = {}
    for trip_id, minutes in trips.items():
        update = pb.TripUpdate()
        for (stop_id, _), minute in zip(TRIPS[trip_id].route.stops, minutes):
            update.stop_time_update.add(stop_id=stop_id).departure.time = int(NOW + minute * 60)
        result[trip_id] = update
    return result


def run(c, lengths=None, now=NOW, **trips):
    c.refresh(updates(**trips), NETWORK, event_time, lengths or {}, now)
    return c.snapshot


def test_longer_gap_means_more_passengers():
    snapshot = run(crowding(), t1=[-25, -23, -21], t2=[-20, -18, -16], t3=[-5, 2, 4])
    assert snapshot.loads["t2"][0] == pytest.approx(50)
    assert snapshot.loads["t3"][0] == pytest.approx(150)
    assert snapshot.loads["t3"][2] == 0  # tout le monde est descendu au terminus


def test_full_tram_leaves_passengers_for_the_next_one():
    lengths = {"t1": 40, "t2": 10, "t3": 40}
    snapshot = run(crowding(), lengths, t1=[-25, -23, -21], t2=[-10, -8, -6], t3=[-5, 2, 4])
    boarded = capacity(10) * CRUSH
    assert snapshot.loads["t2"][0] == pytest.approx(boarded)
    assert snapshot.left_behind == pytest.approx(150 - boarded)
    assert snapshot.loads["t3"][0] == pytest.approx(150 - boarded + 50)


def test_half_the_passengers_change_where_a_tram_stops_short():
    c = crowding()
    snapshot = run(c, t1=[-15, -13, -11], short=[-10, -8], t2=[-5, 2, 4])
    assert snapshot.loads["short"] == [pytest.approx(25), 0]
    assert snapshot.loads["t2"][:2] == [pytest.approx(75), pytest.approx(100)]
    (platform,) = c.platforms(Obj(stop_ids=["b"]), NETWORK, NOW)
    assert snapshot.waiting["1", "b"] == pytest.approx(25)
    assert platform["why"]["index"] == platform["why"]["changing"] == round(100 * 25 / 57)


def test_platform_announces_passengers_about_to_change():
    c = crowding()
    run(c, t1=[-15, -13, -11], short=[-3, 2], t2=[5, 7, 9])
    (platform,) = c.platforms(Obj(stop_ids=["b"]), NETWORK, NOW)
    assert platform["why"]["index"] == 0  # personne ne part de là, et le tram court arrive bientôt
    # 12 min à 10 par minute, dont la moitié change ici : 60 voyageurs, indice plafonné à 100.
    assert platform["why"]["next"] == {"time": NOW + 420, "index": 100, "changing": 100}


def test_platform_without_a_tram_within_the_hour():
    c = crowding()
    run(c, t1=[-15, -13, -11], t2=[90, 92, 94])
    assert c.platforms(STATION, NETWORK, NOW)[0]["why"]["next"] is None


def test_passengers_change_at_the_fork(monkeypatch):
    fork = {**TRIPS, "branch": Obj(line_id="1", route=route(["a", "b", "d"]), headsign="D", block=None)}
    monkeypatch.setitem(TRIPS, "branch", fork["branch"])
    monkeypatch.setitem(NETWORK.stop_names, "d", "Arrêt D")
    c = crowding()
    snapshot = run(c, t1=[-15, -13, -11], branch=[-10, -8, -6], t2=[-5, 2, 4])
    assert snapshot.loads["branch"] == [pytest.approx(25), 0, 0]  # descendus en B, pas en D
    (platform,) = c.platforms(Obj(stop_ids=["b"]), NETWORK, NOW)
    assert platform["why"]["changing"] == round(100 * 25 / 57)
    assert snapshot.loads["t2"][1] == pytest.approx(100)


def test_nobody_boards_a_tram_that_stops_short_without_a_following_one():
    snapshot = run(crowding(), t1=[-15, -13, -11], short=[-10, -8])
    assert snapshot.loads["short"][0] == 0
    assert snapshot.waiting["1", "a"] == pytest.approx(150)


def test_passengers_are_dropped_even_if_the_feed_forgets_the_terminus():
    c = crowding()
    run(c, now=NOW - 540, t1=[-15, -13, -11], short=[-10, -8], t2=[-5, 2, 4])
    snapshot = run(c, t1=[-15, -13, -11], t2=[-5, 2, 4])  # « short » disparaît du flux
    assert snapshot.loads["t2"][1] == pytest.approx(100)


def test_platform_names_every_destination():
    c = crowding()
    run(c, t1=[-15, -13, -11], short=[2, 4], t2=[5, 7, 9])
    assert c.platforms(STATION, NETWORK, NOW)[0]["headsign"] == "B / C"


def test_platform_fills_then_empties():
    before = run(crowding(5), t1=[-12, -10, -8], t2=[1, 3, 5]).waiting["1", "a"]
    after = run(crowding(5), t1=[-12, -10, -8], t2=[-1, 1, 3]).waiting["1", "a"]
    assert (round(before), round(after)) == (60, 5)


def test_platforms_name_the_next_tram_and_skip_terminus():
    c = crowding(5)
    run(c, t1=[-12, -10, -8], t2=[1, 3, 5])
    (platform,) = c.platforms(STATION, NETWORK, NOW)
    assert (platform["line"], platform["headsign"], platform["crowding"]) == ("1", "C", "high")
    assert platform["why"].pop("next") == {"time": NOW + 60, "index": 100, "changing": 0}
    assert platform["why"] == {
        "index": 100, "causes": {"work": 100}, "refused": 0, "changing": 0, "last": NOW - 12 * 60,
    }
    assert c.platforms(Obj(stop_ids=["c"]), NETWORK, NOW) == []


def test_levels_on_board_and_on_arrival():
    c = crowding()
    run(c, {"t2": 20}, t1=[-20, -18, -16], t2=[-5, 2, 4])
    assert c.on_board("t2", NOW) == "high"
    assert c.on_arrival("t2", NETWORK, {"a"}) == "low"  # vide avant son premier arrêt
    assert c.on_arrival("t2", NETWORK, {"b"}) == "high"
    assert c.on_board("bus", NOW) is None


def test_finished_trips_are_remembered_but_canceled_ones_never_come():
    c = crowding()
    run(c, t1=[-9, -7, -5], t2=[5, 7, 9])
    c.refresh({}, NETWORK, event_time, {}, NOW)
    assert set(c.passages.trips) == {"t1"}


def test_no_estimate_at_night():
    night = datetime(2027, 1, 12, 3, 0, tzinfo=PARIS).timestamp()
    c = crowding()
    run(c, now=night, t1=[-5, 2, 4])
    assert c.on_board("t1", night) is None


def test_missing_times_and_loops():
    assert complete([None, 100, None, 300, None]) == [10, 100, 200, 300, 390]
    loop = route(["a", "b", "a"])
    assert match_times(loop, [("a", 1), ("b", 2), ("a", 3)]) == {0: 1, 1: 2, 2: 3}
    assert match_times(loop, [("b", 2), ("a", 3)]) == {1: 2, 2: 3}
    assert [level(v, (1, 2)) for v in (0.5, 1, 2)] == ["low", "medium", "high"]


def test_simulation_conserves_passengers():
    c = crowding()
    c.passages.update(updates(t1=[-25, -23, -21], t2=[-10, -8, -6]), NETWORK, event_time, NOW)
    lengths = Lengths()
    lengths.update({"t1": 40, "t2": 5}, NETWORK, NOW)
    s = simulate(c.passages, c.demand, NETWORK, lengths, NOW)
    arrived = 10 * (8 + 15 + 10)  # 8 min avant le premier tram, puis jusqu'à maintenant
    assert s.loads["t1"][0] + s.loads["t2"][0] + s.waiting["1", "a"] == pytest.approx(arrived)


def test_explanation_adds_up_and_names_stops():
    pairs = [["arreta", "arretb", purposes([900] * 10)], ["arreta", "arretc", purposes([900] * 10)],
             ["arretb", "arretc", purposes([450] * 10)]]
    context = Context()
    context.weather = {int(NOW // 3600 * 3600): (1.1, "Pluie")}
    ridership = Ridership({"school_holidays": [["2027-01-10", "2027-01-20"]], "trips": {"1": pairs}})
    context.events = [Event("Concert", "Corum", ("arretc",), 560, NOW + 1800, NOW + 9000)]
    c = Crowding(Demand(ridership, context))
    snapshot = run(c, t1=[-15, -13, -11], t2=[-5, -1, 4])
    why = c.why_on_board("t2", NETWORK, NOW)
    assert set(why["causes"]) == {"work", "day", "weather", "events"}
    assert why["causes"]["day"] < 0 < why["causes"]["events"]
    assert sum(why["causes"].values()) == why["index"]
    assert why["index"] == round(100 * snapshot.loads["t2"][1] / capacity(None))
    # Ceux qui allaient à B sont descendus : ils ne comptent plus parmi les montées à A.
    assert [s["name"] for s in why["stops"]] == ["Arrêt A", "Arrêt B"]
    assert sum(s["percent"] for s in why["stops"]) == pytest.approx(100, abs=1)


def test_explanation_counts_passengers_refused_by_the_previous_tram():
    c = crowding()
    trips = {"t1": [-25, -23, -21], "t2": [-10, -8, -6]}
    s = run(c, {"t1": 40, "t2": 10, "t3": 40}, **trips, t3=[-5, 2, 4])
    refused = round(150 - capacity(10) * CRUSH)
    assert c.why_on_board("t3", NETWORK, NOW)["refused"] == round(100 * refused / capacity(40))
    assert c.why_on_board("t2", NETWORK, NOW)["refused"] == 0
    s = run(crowding(), {"t1": 40, "t2": 10}, **trips, t3=[5, 7, 9])
    assert round(s.queues["1", "a"][1]) == refused


def test_tram_length_follows_the_vehicle_from_trip_to_trip():
    trips = {t: Obj(line_id="2", route=ROUTE, block=b) for t, b in
             (("now", "b1"), ("next", "b1"), ("other", "b2"), ("unknown", "b3"))}
    network, lengths = Obj(trips=trips), Lengths()
    lengths.update({"now": 32.5, "other": 42}, network, NOW)
    lengths.update({"other": 42}, network, NOW + 60)  # la rame « b1 » est entre deux courses
    assert lengths.estimate("next", trips["next"]) == 32.5
    assert lengths.of("unknown", trips["unknown"]) is None
    assert lengths.estimate("unknown", trips["unknown"]) == 42  # moyenne de la ligne
    lengths.update({}, network, NOW + 86400)
    assert lengths.of("next", trips["next"]) is None  # demain, une autre rame


def test_short_tram_is_fuller():
    times = {"t1": [-20, -18, -16], "t2": [-10, 2, 4]}
    index = {}
    for length in (32.5, 42):
        c = crowding()
        run(c, {"t1": 42, "t2": length}, **times)
        index[length] = c.why_on_board("t2", NETWORK, NOW)["index"]
    assert index[32.5] == pytest.approx(index[42] * 42 / 32.5, abs=1)


def test_dump_and_restore_survive_json_roundtrip():
    original = crowding()
    run(original, {"t1": 40, "t2": 32.5}, t1=[-25, -23, -21], t2=[-10, -8, -6])
    saved = json.loads(json.dumps(original.dump()))

    restored = crowding()
    restored.restore(saved, NOW + 60)
    assert restored.passages.trips == original.passages.trips
    assert restored.lengths.day == original.lengths.day
    assert restored.lengths.known == original.lengths.known
    assert restored.lengths.typical == original.lengths.typical

    # Le Snapshot se recalcule à l'identique au prochain refresh.
    snap_a = run(original, {}, now=NOW + 60, t3=[-4, 2, 4])
    snap_b = run(restored, {}, now=NOW + 60, t3=[-4, 2, 4])
    assert snap_b.loads["t3"] == pytest.approx(snap_a.loads["t3"])


def test_restore_ignores_other_service_day_and_invalid_state():
    original = crowding()
    run(original, {"t1": 32.5}, t1=[-10, -8, -6])
    saved = json.loads(json.dumps(original.dump()))

    next_day = crowding()
    next_day.restore(saved, NOW + 86400)
    assert next_day.lengths.day is None
    assert next_day.lengths.known == {}
    assert next_day.lengths.typical == {}
    assert next_day.passages.trips == {}

    for bad in (
        None,
        "pas un dict",
        {"passages": "mauvais", "lengths": "mauvais"},
        {"passages": {"t1": ["pas une heure"]}, "lengths": {"day": "pas-une-date", "known": {}, "typical": {}}},
        {"passages": {"t1": [True]}, "lengths": {"day": "2027-01-12", "known": {"t1": -5}, "typical": {}}},
    ):
        c = crowding()
        c.restore(bad, NOW)
        assert c.passages.trips == {}
        assert c.lengths.known == {}


def test_bustram_unknown_length_uses_bustram_default_not_tram_default():
    import dataclasses

    from backend.parameters import DEFAULTS

    trips = {
        "a1": Obj(line_id="A", route=ROUTE, headsign="C", block="ba1"),
        "a2": Obj(line_id="A", route=ROUTE, headsign="C", block="ba2"),
    }
    net = Obj(
        lines={"A": Obj(mode="tram", vehicle="bustram")},
        trips=trips,
        stop_names={"a": "Arrêt A", "b": "Arrêt B", "c": "Arrêt C"},
    )
    pairs = [["arreta", "arretc", purposes([10 * 90] * 10)]]
    c = Crowding(Demand(Ridership({"school_holidays": [], "trips": {"A": pairs}})))
    upd = {}
    for tid, mins in (("a1", [-25, -23, -21]), ("a2", [-10, -8, -6])):
        u = pb.TripUpdate()
        for (sid, _), m in zip(ROUTE.stops, mins):
            u.stop_time_update.add(stop_id=sid).departure.time = int(NOW + m * 60)
        upd[tid] = u

    # Aucune longueur observée : capacité calculée sur 12,2 m, jamais 38 m.
    c.refresh(upd, net, event_time, {}, NOW)
    bustram_cap = capacity(None, vehicle="bustram")
    assert bustram_cap == pytest.approx(12.2 * DEFAULTS.crowding.passengers_per_meter)
    assert c.snapshot.capacities["a2"] == pytest.approx(bustram_cap)
    # 150 voyageurs en 15 min : un bustram de 12,2 m refuse du monde (contrairement à 38 m).
    assert c.snapshot.loads["a2"][0] == pytest.approx(bustram_cap * CRUSH)
    assert c.snapshot.left_behind == pytest.approx(150 - bustram_cap * CRUSH)
    assert c.why_on_board("a2", net, NOW)["length"] is None
    assert c.length("a2", net) is None

    # Surchargeable via Parameters (ex. bus articulé de 18 m par défaut).
    custom = dataclasses.replace(
        DEFAULTS,
        crowding=dataclasses.replace(DEFAULTS.crowding, default_bustram_length_m=18.0),
    )
    c2 = Crowding(Demand(Ridership({"school_holidays": [], "trips": {"A": pairs}})))
    c2.refresh(upd, net, event_time, {}, NOW, params=custom)
    assert c2.snapshot.capacities["a2"] == pytest.approx(18.0 * DEFAULTS.crowding.passengers_per_meter)

    # Une longueur observée l'emporte sur la valeur par défaut.
    c3 = Crowding(Demand(Ridership({"school_holidays": [], "trips": {"A": pairs}})))
    c3.refresh(upd, net, event_time, {"a2": 18.0}, NOW)
    assert c3.snapshot.capacities["a2"] == pytest.approx(18.0 * DEFAULTS.crowding.passengers_per_meter)
    assert c3.length("a2", net) == 18.0


def test_missing_ridership_for_bustram_does_not_crash():
    trips = {
        "t1": Obj(line_id="1", route=ROUTE, headsign="C", block="b1"),
        "a1": Obj(line_id="A", route=ROUTE, headsign="C", block="ba1"),
    }
    net = Obj(
        lines={
            "1": Obj(mode="tram", vehicle="tram"),
            "A": Obj(mode="tram", vehicle="bustram"),
        },
        trips=trips,
        stop_names={"a": "Arrêt A", "b": "Arrêt B", "c": "Arrêt C"},
    )
    c = crowding()  # demande uniquement pour la ligne "1", rien pour "A"
    upd = {}
    for tid, mins in (("t1", [-5, 2, 4]), ("a1", [-5, 2, 4])):
        u = pb.TripUpdate()
        for (sid, _), m in zip(ROUTE.stops, mins):
            u.stop_time_update.add(stop_id=sid).departure.time = int(NOW + m * 60)
        upd[tid] = u

    c.refresh(upd, net, event_time, {"a1": 12.2}, NOW)
    assert c.on_board("t1", NOW) is not None
    assert c.on_board("a1", NOW) is None
    assert c.why_on_board("a1", net, NOW) is None
    assert c.on_arrival("a1", net, {"b"}) is None
    assert c.length("a1", net) == 12.2
    platforms = c.platforms(STATION, net, NOW)
    assert all(p["line"] != "A" for p in platforms)
