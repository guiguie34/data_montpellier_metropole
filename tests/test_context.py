import json
from datetime import date, datetime

import pytest
from google.transit import gtfs_realtime_pb2 as pb

from backend import context as ctx
from backend.context import Context, Surge, Train
from backend.events import Event
from backend.ridership import PARIS, Demand, Ridership

DAY = date(2027, 1, 12)


def at(hour, minute=0):
    return datetime(2027, 1, 12, hour, minute, tzinfo=PARIS).timestamp()


def train(arrival=None, departure=None, trip="T", station="87773002"):
    return Train(trip, station, arrival, departure, 1)


def test_surge_delivers_everyone_once():
    s = Surge(100, 0, 20, 100)
    assert s.between(-10, 200) == 100
    assert s.between(0, 20) == pytest.approx(20)
    assert s.between(0, 50) + s.between(50, 100) == pytest.approx(100)


def test_trains_concentrate_passengers_without_adding_any():
    c = Context()
    c.set_trains([train(arrival=at(17, 30))], DAY)
    whole = c.rail_duration("garestroch", "x", at(17), at(18, 30))
    assert whole == pytest.approx(5400, rel=0.01)
    after = c.rail_duration("garestroch", "x", at(17, 33), at(17, 43))
    before = c.rail_duration("garestroch", "x", at(17, 18), at(17, 28))
    assert after > 600 > before
    assert c.rail_duration("ailleurs", "x", at(17, 33), at(17, 43)) == 600


def test_delays_move_trains_and_cancellations_remove_them():
    feed = pb.FeedMessage()
    for trip, canceled in (("late", False), ("gone", True)):
        update = feed.entity.add(id=trip).trip_update
        update.trip.trip_id, update.trip.start_date = trip, "20270112"
        if canceled:
            update.trip.schedule_relationship = pb.TripDescriptor.CANCELED
        else:
            stop = update.stop_time_update.add(stop_id="StopPoint:OCETGV INOUI-87773002")
            stop.arrival.time = int(at(17, 50))
    trains = [train(at(17, 30), trip=t) for t in ("late", "gone", "ontime")]
    result = ctx.apply_delays(trains, feed, pb.TripDescriptor.CANCELED)
    assert [(t.trip_id, t.arrival) for t in result] == [("late", at(17, 50)), ("ontime", at(17, 30))]


def test_event_crowd_comes_before_and_leaves_after():
    pairs = [["arret", "corum", [[10] * 10]], ["corum", "arret", [[10] * 10]]]
    c = Context()
    c.events = [Event("Concert", "Corum", ("corum",), 560, at(20), at(22))]
    demand = Demand(Ridership({"school_holidays": [], "trips": {"1": pairs}}), c)
    demand.prepare(at(19))
    crowd = 560
    going = sum(demand.between("1", "arret", "corum", at(18), at(20)))
    leaving = sum(demand.between("1", "corum", "arret", at(22), at(23)))
    assert going == pytest.approx(crowd, abs=15)
    assert leaving == pytest.approx(crowd, abs=15)
    assert sum(demand.between("1", "corum", "arret", at(18), at(20))) < 15


def test_market_crowd_is_spread_and_not_counted_twice():
    pairs = [["arret", "peyrou", [[0] * 10] * 4], ["peyrou", "arret", [[1] * 10] * 4]]
    pairs[0][2][2] = [10] * 10  # 100 trajets d'achat par jour
    market = Event("Marché", "Peyrou", ("peyrou",), 1000, at(10), at(20), lasting=True)
    c = Context()
    c.events = [market]
    plain = Demand(Ridership({"school_holidays": [], "trips": {"1": pairs}}), c)
    plain.prepare(at(12))
    whole = plain.between("1", "arret", "peyrou", at(9), at(21))[-1]
    assert whole == pytest.approx(1000)
    assert 50 < plain.between("1", "arret", "peyrou", at(11), at(12))[-1] < 250
    assert plain.between("1", "peyrou", "arret", at(9), at(22))[-1] == pytest.approx(1000)
    # Les achats doublent à cette date : ces 100 visiteurs sont déjà dans la demande.
    season = {"kinds": {}, "dates": {"01-12": [1.0, 2.0]}}
    busy = Demand(Ridership({"school_holidays": [], "trips": {"1": pairs}}, season), c)
    busy.prepare(at(12))
    assert busy.between("1", "arret", "peyrou", at(9), at(21))[-1] == pytest.approx(900)


def ctx_trips():
    from backend.ridership import load_ridership

    return load_ridership().trips


def test_rail_stops_exist():
    stops = {s for line in ctx_trips().values() for a, b, *_ in line for s in (a, b)}
    assert {s for names in ctx.RAIL_STOPS.values() for s in names} <= stops


def test_weather_factors():
    hourly = {
        "time": [0, 3600, 7200, 10800],
        "temperature_2m": [15, 15, 36, None],
        "precipitation": [0, 1, 0, None],
        "wind_gusts_10m": [10, 10, 10, None],
    }
    factors = ctx.parse_weather(json.dumps({"hourly": hourly}).encode())
    assert factors == {
        0: (1, None),
        3600: (ctx.RAIN, "Pluie"),
        7200: (ctx.HEAT, "Forte chaleur"),
        10800: (1, None),
    }
