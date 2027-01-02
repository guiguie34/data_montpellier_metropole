"""Départs prévus des lignes que la TaM ne publie pas en direct."""

from datetime import datetime

import pytest
from google.transit import gtfs_realtime_pb2 as pb

from backend import planned
from backend.gtfs import load_network
from backend.ridership import PARIS

from tests.test_backend import GTFS, make_zip, trip_update


@pytest.fixture
def network(monkeypatch):
    """T1 (ligne 1) 8 h 00 → 8 h 20, B1 (6) et LOOP (10) à 8 h 00, le 12 janvier ; N1 (6) à 24 h 30."""
    monkeypatch.setitem(GTFS, "calendar_dates", "service_id,date,exception_type\nS,20270112,1\nS,20270113,2\n")
    monkeypatch.setitem(GTFS, "trips", GTFS["trips"] + "6,S,N1,Hôpital,0\n")
    monkeypatch.setitem(
        GTFS, "stop_times", GTFS["stop_times"] + "N1,24:30:00,24:30:00,c2,1\nN1,24:40:00,24:40:00,c9,2\n"
    )
    return load_network(make_zip())


def at(hour, minute=0, day=12):
    return datetime(2027, 1, day, hour, minute, tzinfo=PARIS).timestamp()


def found(network, updates, now, station="c1", departures=()):
    calls = planned.silent_calls(updates, network, now)
    return planned.complete(list(departures), network.stations[station], calls, network, 30)


def test_silent_lines_show_their_timetable(network):
    now = at(7, 50)
    result = found(network, {}, now)
    assert [(d["trip"], d["time"] - now) for d in result] == [("B1", 600), ("T1", 1200), ("LOOP", 1200)]
    assert all(d["planned"] and d["untracked"] and d["delay"] is None for d in result)
    assert [d["trip"] for d in found(network, {}, now, "g1")] == ["LOOP"]  # T1 y finit


def test_followed_lines_are_left_alone(network):
    now = at(7, 50)
    updates = {"T1": trip_update("T1", "1", ("g1", 60, 0))}
    assert [d["line"] for d in found(network, updates, now)] == ["6", "10"]


def test_cancelled_trips_stay_hidden(network):
    cancelled = trip_update("B1", "6")
    cancelled.trip.schedule_relationship = pb.TripDescriptor.CANCELED
    assert "B1" not in [d["trip"] for d in found(network, {"B1": cancelled}, at(7, 50))]


def test_only_the_next_two_hours_of_running_days(network):
    assert found(network, {}, at(5, 50)) == []
    assert found(network, {}, at(8, 15)) == []
    assert found(network, {}, at(7, 50, day=13)) == []  # ne circule pas ce jour-là
    for now in (at(23, 0), at(0, 10, day=13)):  # après minuit, la course appartient encore à la veille
        assert [(d["trip"], d["time"]) for d in found(network, {}, now)] == [("N1", at(0, 30, day=13))]


def test_a_bus_published_under_an_unknown_trip_is_not_shown_twice(network):
    now = at(7, 50)
    live = {"line": "6", "stop": "c2", "time": now + 900, "trip": "S_1"}
    result = found(network, {}, now, departures=[live])
    assert [d["trip"] for d in result] == ["S_1", "T1", "LOOP"]
