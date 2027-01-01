import io
import json
import zipfile
from datetime import date, datetime, timedelta, timezone

import pytest
from google.transit import gtfs_realtime_pb2 as pb

from backend.gtfs import load_network
from backend.history import (
    PassageTracker,
    fill_planned,
    planned_moment,
    planned_times,
    planned_trips,
    positions,
    seen_trips,
    service_day,
    trip_starts,
)
from backend.realtime import index_trip_updates
from backend.ridership import PARIS

BASE = int(datetime(2026, 6, 10, 12, 0, tzinfo=PARIS).timestamp())


def make_gtfs() -> bytes:
    files = {
        "routes": (
            "route_id,route_short_name,route_long_name,route_type,route_color,route_text_color\n"
            "1,1,Mosson - Odysseum,0,005CA9,FFFFFF\n"
            "6,6,Six,3,E94190,FFFFFF\n"
        ),
        "trips": (
            "route_id,service_id,trip_id,trip_headsign,direction_id\n"
            "1,S1,T1,Odysseum,0\n"
            "1,S1,LATE,Mosson,1\n"
            "6,S2,T2,Pas ce jour,0\n"
            "999,S1,T999,Ligne inconnue,0\n"
        ),
        "stops": (
            "stop_id,stop_name,stop_lat,stop_lon\n"
            "s1,Mosson,43.616,3.820\n"
            "s2,Comédie,43.608,3.879\n"
        ),
        "stop_times": (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            "T1,12:10:00,12:10:00,s2,2\n"
            "T1,12:00:00,12:00:00,s1,1\n"
            "LATE,25:30:00,,s1,1\n"
            "LATE,25:45:00,25:45:00,s2,2\n"
            "T2,29:50:00,29:50:00,s1,1\n"
        ),
        "calendar_dates": (
            "service_id,date,exception_type\n"
            "S1,20260610,1\n"
            "S2,20260610,2\n"
            "S2,20260611,1\n"
        ),
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, content in files.items():
            archive.writestr(f"{name}.txt", content)
    return buffer.getvalue()


def make_tu_feed(*trips) -> dict:
    """Construit un dictionnaire comme `realtime.index_trip_updates`."""
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    for spec in trips:
        tu = feed.entity.add(id=spec["trip_id"]).trip_update
        tu.trip.trip_id = spec["trip_id"]
        tu.trip.route_id = spec.get("route_id", "1")
        if spec.get("canceled"):
            tu.trip.schedule_relationship = pb.TripDescriptor.CANCELED
        if spec.get("vehicle_id"):
            tu.vehicle.id = spec["vehicle_id"]
        for stop in spec.get("stops", ()):
            s = tu.stop_time_update.add(stop_id=stop["stop_id"])
            if stop.get("skipped"):
                s.schedule_relationship = pb.TripUpdate.StopTimeUpdate.SKIPPED
            if "arr" in stop:
                s.arrival.time = stop["arr"]
                if "arr_delay" in stop:
                    s.arrival.delay = stop["arr_delay"]
            if "dep" in stop:
                s.departure.time = stop["dep"]
                if "dep_delay" in stop:
                    s.departure.delay = stop["dep_delay"]
    return index_trip_updates(feed)


def test_trip_starts_and_planned_trips():
    raw = make_gtfs()
    starts = trip_starts(raw)
    assert starts == {
        "T1": 12 * 3600,
        "LATE": 25 * 3600 + 30 * 60,
        "T2": 29 * 3600 + 50 * 60,
    }
    network = load_network(raw)
    assert planned_trips(raw, network, date(2026, 6, 10)) == [
        (date(2026, 6, 10), "T1", "1", "Odysseum", None, None, False),
        (date(2026, 6, 10), "LATE", "1", "Mosson", None, None, False),
    ]
    assert planned_trips(raw, network, date(2026, 6, 11)) == [
        (date(2026, 6, 11), "T2", "6", "Pas ce jour", None, None, False),
    ]


def test_planned_times_complete_what_the_feed_leaves_out():
    times = planned_times(make_gtfs(), {"T1", "LATE"})
    assert times == {
        ("T1", "s1"): 12 * 3600,
        ("T1", "s2"): 12 * 3600 + 600,
        ("LATE", "s1"): 25 * 3600 + 1800,  # sans départ : l'heure d'arrivée
        ("LATE", "s2"): 25 * 3600 + 2700,
    }
    day = date(2026, 6, 10)
    noon = planned_moment(day, 12 * 3600)
    half_past_one = planned_moment(day, 25 * 3600 + 1800)
    assert half_past_one == datetime(2026, 6, 11, 1, 30, tzinfo=PARIS)
    missing = [
        ("T1", "s1", noon + timedelta(seconds=40)),
        ("T1", "s2", noon + timedelta(seconds=600)),  # à l'heure, mais la course est bien suivie
        ("LATE", "s1", half_past_one),  # horaire recopié d'un bout à l'autre : course non suivie
        ("INCONNUE", "s1", noon),
    ]
    assert fill_planned(day, missing, times) == [
        (day, "T1", "s1", noon),
        (day, "T1", "s2", noon + timedelta(seconds=600)),
    ]


def test_planned_moment_survives_clock_changes():
    # Nuit du passage à l'heure d'été : 8 h reste 8 h.
    assert planned_moment(date(2026, 3, 29), 8 * 3600) == datetime(2026, 3, 29, 8, 0, tzinfo=PARIS)


def test_planned_times_leave_out_a_stop_served_twice():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(
            "stop_times.txt",
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            "B,8:00:00,8:00:00,a,1\nB,8:05:00,8:05:00,b,2\nB,8:20:00,8:20:00,a,3\n",
        )
    assert planned_times(buffer.getvalue(), {"B"}) == {("B", "b"): 8 * 3600 + 300}


def test_service_day_after_midnight_and_dst():
    # Course de 25:30 (01:30 le lendemain) et de 29:50 (05:50 le lendemain, après 5 h).
    t_2530 = datetime(2026, 6, 11, 1, 45, tzinfo=PARIS).timestamp()
    assert service_day(t_2530, 25 * 3600 + 30 * 60) == date(2026, 6, 10)

    t_2950 = datetime(2026, 6, 11, 6, 10, tzinfo=PARIS).timestamp()
    assert service_day(t_2950, 29 * 3600 + 50 * 60) == date(2026, 6, 10)

    # Sans start_s : repli sur service_time (coupure à 5 h).
    assert service_day(t_2530, None) == date(2026, 6, 10)
    assert service_day(t_2950, None) == date(2026, 6, 11)

    # Passage à l'heure d'été : nuit du 28 au 29 mars 2026 (02:00 -> 03:00).
    spring_late_wall = datetime(2026, 3, 29, 3, 30, tzinfo=PARIS).timestamp()
    assert service_day(spring_late_wall, 27 * 3600 + 30 * 60) == date(2026, 3, 28)
    spring_late_gtfs = datetime(2026, 3, 29, 4, 30, tzinfo=PARIS).timestamp()
    assert service_day(spring_late_gtfs, 27 * 3600 + 30 * 60) == date(2026, 3, 28)
    spring_morning = datetime(2026, 3, 29, 6, 0, tzinfo=PARIS).timestamp()
    assert service_day(spring_morning, 6 * 3600) == date(2026, 3, 29)
    assert service_day(spring_morning - 5, 6 * 3600) == date(2026, 3, 29)

    # Passage à l'heure d'hiver : nuit du 24 au 25 octobre 2026 (03:00 -> 02:00).
    autumn_late = datetime(2026, 10, 25, 3, 30, tzinfo=PARIS).timestamp()
    assert service_day(autumn_late, 27 * 3600 + 30 * 60) == date(2026, 10, 24)
    autumn_morning = datetime(2026, 10, 25, 6, 0, tzinfo=PARIS).timestamp()
    assert service_day(autumn_morning, 6 * 3600) == date(2026, 10, 25)


def test_passage_emitted_once_and_prefers_departure_except_last_stop():
    tracker = PassageTracker({"T1": 12 * 3600})
    updates = make_tu_feed(
        {
            "trip_id": "T1",
            "stops": [
                # Arrêt intermédiaire : préfère departure à arrival.
                {"stop_id": "s1", "arr": BASE - 10, "arr_delay": 0, "dep": BASE, "dep_delay": 30},
                # Dernier arrêt : préfère arrival à departure.
                {"stop_id": "s2", "arr": BASE + 100, "arr_delay": 60, "dep": BASE + 160, "dep_delay": 120},
            ],
        }
    )
    assert tracker.update(updates, BASE + 119) == []

    # À +120 s de BASE, s1 est rendu une seule fois.
    rows = tracker.update(updates, BASE + 120)
    assert rows == [
        (
            date(2026, 6, 10),
            "T1",
            "s1",
            datetime.fromtimestamp(BASE - 30, timezone.utc),
            datetime.fromtimestamp(BASE, timezone.utc),
            False,
        )
    ]
    assert rows[0][3].tzinfo == timezone.utc
    assert rows[0][4].tzinfo == timezone.utc

    # Toujours présent dans le flux plus tard : jamais dupliqué.
    assert tracker.update(updates, BASE + 200) == []

    # À +120 s de l'arrivée au terminus (BASE + 100), s2 est rendu avec arrival.
    rows = tracker.update(updates, BASE + 220)
    assert rows == [
        (
            date(2026, 6, 10),
            "T1",
            "s2",
            datetime.fromtimestamp(BASE + 40, timezone.utc),
            datetime.fromtimestamp(BASE + 100, timezone.utc),
            False,
        )
    ]


def test_passage_disappearance_near_vs_far_and_missing_delay():
    tracker = PassageTracker({"T1": 12 * 3600})
    updates = make_tu_feed(
        {
            "trip_id": "T1",
            "stops": [
                {"stop_id": "near", "dep": BASE + 45},  # sans delay -> planned_at = None
                {"stop_id": "far", "dep": BASE + 180, "dep_delay": 0},
            ],
        }
    )
    assert tracker.update(updates, BASE) == []

    # La course disparaît : near (à <= 60 s) est rendu, far (> 60 s) est abandonné.
    rows = tracker.update({}, BASE)
    assert rows == [
        (
            date(2026, 6, 10),
            "T1",
            "near",
            None,
            datetime.fromtimestamp(BASE + 45, timezone.utc),
            False,
        )
    ]

    # Si `far` réapparaît ensuite, il n'est pas perdu et sera rendu quand il passe.
    reappeared = make_tu_feed(
        {"trip_id": "T1", "stops": [{"stop_id": "far", "dep": BASE + 180, "dep_delay": 0}]}
    )
    assert tracker.update(reappeared, BASE + 100) == []
    rows = tracker.update(reappeared, BASE + 300)
    assert len(rows) == 1 and rows[0][2] == "far"


def test_skipped_and_canceled_trips():
    tracker = PassageTracker({"T1": 12 * 3600, "T2": 12 * 3600})
    # Arrêt d'abord prévu à BASE + 60, puis marqué SKIPPED sans heure : l'heure prévue est gardée.
    first = make_tu_feed(
        {
            "trip_id": "T1",
            "stops": [
                {"stop_id": "s1", "dep": BASE + 90, "dep_delay": 30},
                {"stop_id": "s2", "skipped": True},  # SKIPPED sans heure connue -> rendu tout de suite
            ],
        }
    )
    rows = tracker.update(first, BASE)
    assert rows == [(date(2026, 6, 10), "T1", "s2", None, None, True)]

    skipped_later = make_tu_feed(
        {"trip_id": "T1", "stops": [{"stop_id": "s1", "skipped": True}]}
    )
    assert tracker.update(skipped_later, BASE + 59) == []
    assert tracker.update(skipped_later, BASE + 60) == [
        (date(2026, 6, 10), "T1", "s1", datetime.fromtimestamp(BASE + 60, timezone.utc), None, True)
    ]

    # Course annulée : aucun passage pour les arrêts à venir (même dans moins de 60 s).
    running = make_tu_feed(
        {
            "trip_id": "T2",
            "stops": [
                {"stop_id": "past", "dep": BASE - 20, "dep_delay": 0},
                {"stop_id": "soon", "dep": BASE + 30, "dep_delay": 0},
            ],
        }
    )
    assert tracker.update(running, BASE) == []
    canceled = make_tu_feed({"trip_id": "T2", "canceled": True, "stops": []})
    rows = tracker.update(canceled, BASE + 10)
    assert [r[2] for r in rows] == ["past"]


def test_passage_tracker_dump_restore_and_memory_bound():
    starts = {"T1": 12 * 3600}
    t1 = PassageTracker(starts)
    updates = make_tu_feed(
        {
            "trip_id": "T1",
            "stops": [
                {"stop_id": "s1", "dep": BASE - 200, "dep_delay": 0},
                {"stop_id": "s2", "dep": BASE + 30, "dep_delay": 0},
            ],
        }
    )
    assert [r[2] for r in t1.update(updates, BASE)] == ["s1"]

    saved = json.loads(json.dumps(t1.dump()))
    t2 = PassageTracker(starts)
    t2.restore(saved)

    # s1 ne repart pas en double, s2 est bien rendu après redémarrage.
    assert t2.update(updates, BASE + 100) == []
    assert [r[2] for r in t2.update(updates, BASE + 150)] == ["s2"]

    # Au-delà de 12 h, la mémoire est purgée.
    t2.update({}, BASE + 12 * 3600 + 200)
    assert t2.dump() == {"pending": [], "emitted": []}


def make_vehicle_feed(*vehicles) -> pb.FeedMessage:
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    for spec in vehicles:
        v = feed.entity.add(id=spec["id"]).vehicle
        v.vehicle.id = spec["id"]
        if spec.get("trip_id"):
            v.trip.trip_id = spec["trip_id"]
        if spec.get("route_id"):
            v.trip.route_id = spec["route_id"]
        if spec.get("ts") is not None:
            v.timestamp = spec["ts"]
        if spec.get("pos", True):
            v.position.latitude, v.position.longitude = 43.61, 3.88
            if "bearing" in spec:
                v.position.bearing = spec["bearing"]
            if "speed" in spec:
                v.position.speed = spec["speed"]
    return feed


def test_seen_trips():
    raw = make_gtfs()
    network = load_network(raw)
    starts = trip_starts(raw)
    late_ts = int(datetime(2026, 6, 11, 1, 35, tzinfo=PARIS).timestamp())

    tu = make_tu_feed(
        {
            "trip_id": "T1",
            "route_id": "1",
            "stops": [{"stop_id": "s1", "dep": BASE + 60, "dep_delay": 0}],
        },
        {
            "trip_id": "LATE",
            "route_id": "1",
            "canceled": True,
            "stops": [{"stop_id": "s1", "dep": late_ts, "dep_delay": 0}],
        },
        {
            "trip_id": "T2",
            "route_id": "6",
            "canceled": True,
            "stops": [{"stop_id": "s1", "dep": late_ts + 4 * 3600, "dep_delay": 0}],
        },
        {
            "trip_id": "T999",
            "route_id": "999",
            "stops": [{"stop_id": "s1", "dep": BASE + 60, "dep_delay": 0}],
        },
    )
    feed = make_vehicle_feed(
        {"id": "2001", "trip_id": "T1", "route_id": "1", "ts": BASE - 10},
        {"id": "2002", "trip_id": "INCONNUE", "route_id": "6", "ts": BASE - 5},
        # Course annulée mais vue circuler : first_seen est renseigné.
        {"id": "2003", "trip_id": "T2", "route_id": "6", "ts": BASE - 5},
        {"id": "2004", "trip_id": "", "route_id": "1", "ts": BASE - 5},  # sans trip_id -> ignoré
        {"id": "2005", "trip_id": "T1", "route_id": "1", "ts": BASE - 5000},  # trop vieux -> ignoré
    )

    seen = {row[1]: row for row in seen_trips(tu, feed, network, starts, BASE)}
    assert set(seen) == {"T1", "LATE", "T2", "INCONNUE"}
    now_utc = datetime.fromtimestamp(BASE, timezone.utc)
    assert seen["T1"] == (date(2026, 6, 10), "T1", "1", "Odysseum", "2001", now_utc, False)
    assert seen["LATE"] == (date(2026, 6, 10), "LATE", "1", "Mosson", None, None, True)
    assert seen["T2"] == (date(2026, 6, 10), "T2", "6", "Pas ce jour", "2003", now_utc, True)
    assert seen["INCONNUE"] == (date(2026, 6, 10), "INCONNUE", "6", None, "2002", now_utc, False)


def test_positions_filters_and_normalizes_bearing():
    raw = make_gtfs()
    network = load_network(raw)
    feed = make_vehicle_feed(
        {"id": "2001", "trip_id": "T1", "route_id": "1", "ts": BASE - 10, "bearing": 359.7, "speed": 11.5},
        {"id": "2002", "trip_id": "INCONNUE", "route_id": "6", "ts": BASE - 5, "bearing": -10.0},
        {"id": "2003", "trip_id": "T1", "route_id": "1", "ts": BASE + 400},  # > 5 min dans le futur
        {"id": "2004", "trip_id": "T1", "route_id": "1", "ts": BASE - 4000},  # > 1 h dans le passé
        {"id": "2005", "trip_id": "T1", "route_id": "1", "ts": None},  # sans heure
        {"id": "2006", "trip_id": "T1", "route_id": "1", "ts": BASE - 5, "pos": False},  # sans position
    )

    rows = positions(feed, network, BASE)
    assert len(rows) == 2
    assert rows[0] == (
        datetime.fromtimestamp(BASE - 10, timezone.utc),
        "2001",
        "T1",
        "1",
        pytest.approx(43.61, abs=1e-5),
        pytest.approx(3.88, abs=1e-5),
        0,
        11.5,
    )
    assert rows[1] == (
        datetime.fromtimestamp(BASE - 5, timezone.utc),
        "2002",
        "INCONNUE",
        "6",
        pytest.approx(43.61, abs=1e-5),
        pytest.approx(3.88, abs=1e-5),
        350,
        None,
    )


def test_a_trip_canceled_long_before_its_departure_keeps_its_day():
    """Sans horaire dans le flux, le jour est celui du prochain départ, ou de celui qui vient d'avoir lieu."""
    network = load_network(make_gtfs())
    starts = {"T1": 18 * 3600, "LATE": 25 * 3600 + 1800}
    canceled = make_tu_feed({"trip_id": "T1", "canceled": True}, {"trip_id": "LATE", "canceled": True})
    morning = BASE - 4 * 3600  # 8 h le 10 juin
    assert {r[0] for r in seen_trips(canceled, None, network, starts, morning)} == {date(2026, 6, 10)}


def test_a_passage_is_remembered_while_the_feed_keeps_it():
    tracker = PassageTracker({"T1": 12 * 3600})
    updates = make_tu_feed({"trip_id": "T1", "stops": [{"stop_id": "s1", "dep": BASE - 200, "dep_delay": 0}]})
    assert len(tracker.update(updates, BASE)) == 1
    for minutes in range(30, 180, 30):
        assert tracker.update(updates, BASE + minutes * 60) == []
    tracker.update({}, BASE + 5 * 3600)
    assert tracker.dump()["emitted"] == []
