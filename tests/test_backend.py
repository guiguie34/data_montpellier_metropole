import asyncio
import io
import json
import zipfile

import httpx
import pytest
from google.transit import gtfs_realtime_pb2 as pb

from backend.motion import Move
from backend import fleet, realtime
from backend.gtfs import Place, Station, group_stations, load_network, planned_calls

NOW = 1_800_000_000

GTFS = {
    "routes": "route_id,route_short_name,route_long_name,route_type,route_color,route_text_color\n"
    "1,1,Mosson - Gare,0,005CA9,FFFFFF\n"
    "10,10,Dix,3,FBBA00,000000\n"
    "6,6,Six,3,E94190,FFFFFF\n",
    "trips": "route_id,service_id,trip_id,trip_headsign,direction_id\n"
    "1,S,T1,Gare,0\n6,S,B1,Hôpital,0\n10,S,LOOP,Boucle,0\n",
    "stops": "stop_id,stop_name,stop_lat,stop_lon\n"
    "a1,Mosson,43.6160,3.8200\n"
    "c1,Comédie,43.6085,3.8795\n"
    "c2,Comédie,43.6087,3.8797\n"
    "c9,Comédie,43.7000,3.8797\n"
    "g1,Gare,43.6000,3.8900\n"
    "x1,Jamais desservi,43.6000,3.8900\n",
    "stop_times": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
    # volontairement dans le désordre, avec un numéro à deux chiffres
    "T1,08:20:00,08:20:00,g1,10\nT1,08:00:00,08:00:00,a1,1\nT1,08:10:00,08:10:00,c1,2\n"
    "B1,08:00:00,08:00:00,c2,1\nB1,08:10:00,08:10:00,c9,2\n"
    "LOOP,08:00:00,08:00:00,g1,1\nLOOP,08:10:00,08:10:00,c1,2\nLOOP,08:20:00,08:20:00,g1,3\n",
}


def make_zip():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, content in GTFS.items():
            archive.writestr(f"{name}.txt", content)
    return buffer.getvalue()


@pytest.fixture(scope="module")
def network():
    return load_network(make_zip())


def test_bus_follows_its_official_track_without_counting_as_a_tram():
    near = [[3.8797, 43.6087], [3.8797, 43.65], [3.8797, 43.70]]
    track = {
        "features": [
            {
                "geometry": {"type": "LineString", "coordinates": near},
                "properties": {"num_exploitation": 6},
            }
        ]
    }
    trips = load_network(make_zip(), None, json.dumps(track).encode()).trips
    assert [stop for stop, _ in trips["B1"].road.stops] == ["c2", "c9"]
    assert trips["B1"].route is None  # l'affluence n'est estimée que pour les trams
    assert trips["LOOP"].road is None  # pas de tracé publié : rien à suivre
    assert load_network(make_zip()).trips["B1"].road is None


def trip_update(trip_id, route_id, *stops):
    """stops : (stop_id, secondes à partir de maintenant, retard)"""
    update = pb.TripUpdate()
    update.trip.trip_id, update.trip.route_id = trip_id, route_id
    for stop_id, offset, delay in stops:
        s = update.stop_time_update.add(stop_id=stop_id)
        s.departure.time, s.departure.delay = NOW + offset, delay
    return update


def test_lines_sorted_trams_first_then_numeric(network):
    assert [line["name"] for line in network.to_json()["lines"]] == ["1", "6", "10"]


def test_path_follows_stop_sequence_numerically(network):
    assert network.lines["1"].paths == [[[3.82, 43.616], [3.8795, 43.6085], [3.89, 43.6]]]


def test_official_tram_track_is_preferred():
    track = {
        "features": [
            {
                "geometry": {"type": "LineString", "coordinates": [[3.1, 43.1], [3.2, 43.2]]},
                "properties": {"num_exploitation": 1},
            }
        ]
    }
    network = load_network(make_zip(), json.dumps(track).encode())
    assert network.lines["1"].paths == [[[3.1, 43.1], [3.2, 43.2]]]
    assert len(network.lines["6"].paths) == 1


def test_official_bus_track_replaces_straight_lines_between_stops():
    track = {
        "features": [
            {
                "properties": {"num_exploitation": 6},
                "geometry": {"type": "LineString", "coordinates": [[3.1, 43.1], [3.2, 43.2]]},
            }
        ]
    }
    network = load_network(make_zip(), None, json.dumps(track).encode())
    assert network.lines["6"].paths == [[[3.1, 43.1], [3.2, 43.2]]]
    assert network.lines["6"].mode == "bus"
    assert network.lines["6"].vehicle == "bus"
    assert network.lines["1"].paths  # le tram, lui, reste tracé d'arrêt en arrêt


def test_bustram_promoted_to_tram_mode_with_routes_precision_and_order():
    files = {
        "routes": "route_id,route_short_name,route_long_name,route_type,route_color,route_text_color\n"
        "1,1,Mosson - Gare,0,005CA9,FFFFFF\n"
        "5,5,Lavérune - Clapiers,0,287431,FFFFFF\n"
        "A,A,Sablassou - Europe,3,841932,FFFFFF\n"
        "6,6,Six,3,E94190,FFFFFF\n"
        "10,10,Dix,3,FBBA00,000000\n",
        "trips": "route_id,service_id,trip_id,trip_headsign,direction_id\n"
        "1,S,T1,Gare,0\n"
        "5,S,T5,Clapiers,0\n"
        "A,S,TA1,Sablassou,0\n"
        "A,S,TA2,Europe,1\n"
        "6,S,B6,Six,0\n"
        "10,S,B10,Dix,0\n",
        "stops": "stop_id,stop_name,stop_lat,stop_lon\n"
        "e1,Place de l'Europe,43.6070166,3.8927384\n"
        "s1,Sablassou,43.6270166,3.9227384\n",
        "stop_times": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
        "T1,08:00:00,08:00:00,e1,1\nT1,08:10:00,08:10:00,s1,2\n"
        "T5,08:00:00,08:00:00,e1,1\nT5,08:10:00,08:10:00,s1,2\n"
        "TA1,08:00:00,08:00:00,e1,1\nTA1,08:10:00,08:10:00,s1,2\n"
        "TA2,08:20:00,08:20:00,s1,1\nTA2,08:30:00,08:30:00,e1,2\n"
        "B6,08:00:00,08:00:00,e1,1\nB6,08:10:00,08:10:00,s1,2\n"
        "B10,08:00:00,08:00:00,e1,1\nB10,08:10:00,08:10:00,s1,2\n",
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        for name, content in files.items():
            archive.writestr(f"{name}.txt", content)
    gtfs = buf.getvalue()

    # Sans fichier Bustram, la ligne A reste un bus ordinaire, sans erreur.
    without = load_network(gtfs)
    assert without.lines["A"].mode == "bus"
    assert without.lines["A"].vehicle == "bus"
    assert without.trips["TA1"].route is None
    assert [l["name"] for l in without.to_json()["lines"]] == ["1", "5", "6", "10", "A"]

    # Avec fichier Bustram : mode="tram", vehicle="bustram", 7 décimales, courses calées, sans voie unique.
    aller = [[3.89273841, 43.60701661], [3.90773841, 43.61701661], [3.92273841, 43.62701661]]
    retour = list(reversed(aller))
    bustram = json.dumps(
        {
            "features": [
                {
                    "properties": {"nom_ligne": "Bustram A Place de l'Europe > Notre Dame de Sablassou"},
                    "geometry": {"type": "LineString", "coordinates": aller},
                },
                {
                    "properties": {"nom_ligne": "Bustram A Notre Dame de Sablassou > Place de l'Europe"},
                    "geometry": {"type": "LineString", "coordinates": retour},
                },
            ]
        }
    ).encode()
    net = load_network(gtfs, bustram_geojson=bustram)
    data = net.to_json()
    assert [(l["name"], l["mode"], l["vehicle"]) for l in data["lines"]] == [
        ("1", "tram", "tram"),
        ("5", "tram", "tram"),
        ("A", "tram", "bustram"),
        ("6", "bus", "bus"),
        ("10", "bus", "bus"),
    ]
    assert net.lines["A"].paths[0][0] == [3.8927384, 43.6070166]  # 7 décimales comme les trams
    assert net.trips["TA1"].route is not None
    assert net.trips["TA2"].route is not None
    assert net.trips["TA1"].route.track.singles == ()
    assert net.trips["TA2"].route.track.singles == ()
    stop = next(s for s in data["stops"] if s["name"] == "Place de l'Europe")
    assert stop["lines"] == ["1", "5", "A", "6", "10"]

    # Le calcul de trajectoire fonctionne pour un bus de la ligne A.
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    v = feed.entity.add(id="705").vehicle
    v.vehicle.id, v.trip.trip_id, v.trip.route_id = "705", "TA1", "A"
    v.position.latitude, v.position.longitude, v.position.speed = 43.6070166, 3.8927384, 8.0
    v.timestamp = NOW - 5
    updates = {"TA1": trip_update("TA1", "A", ("e1", -5, 0), ("s1", 300, 0))}
    vehicles = realtime.vehicles(feed, updates, net, NOW)
    assert vehicles[0]["motion"] is not None
    assert vehicles[0]["model"]["length"] == 12.2
    assert vehicles[0]["model"]["livery"] == "ribbons"


def test_stations_group_near_platforms_only(network):
    groups = sorted(s.stop_ids for s in network.stations.values())
    assert groups == [["a1"], ["c1", "c2"], ["c9"], ["g1"]]
    assert network.stations["c1"].line_ids == {"1", "6", "10"}


def test_departures_sorted_without_past_cancelled_or_skipped(network):
    cancelled = trip_update("X", "6", ("c1", 60, 0))
    cancelled.trip.schedule_relationship = pb.TripDescriptor.CANCELED
    skipped = trip_update("Y", "6", ("c1", 60, 0))
    skipped.stop_time_update[0].schedule_relationship = pb.TripUpdate.StopTimeUpdate.SKIPPED
    updates = {
        "B1": trip_update("B1", "6", ("c2", 300, 120)),
        "T1": trip_update("T1", "1", ("a1", -500, 0), ("c1", 100, 0), ("g1", 900, 0)),
        "old": trip_update("old", "6", ("c1", -10, 0)),
        "X": cancelled,
        "Y": skipped,
    }
    result = realtime.departures(network.stations["c1"], updates, network, NOW)
    assert [(d["trip"], d["headsign"], d["delay"]) for d in result] == [
        ("T1", "Gare", 0),
        ("B1", "Hôpital", 120),
    ]


def test_departures_exclude_terminus_but_keep_loops(network):
    updates = {
        "T1": trip_update("T1", "1", ("g1", 100, 0)),
        "LOOP": trip_update("LOOP", "10", ("g1", 200, 0)),
    }
    result = realtime.departures(network.stations["g1"], updates, network, NOW)
    assert [d["trip"] for d in result] == ["LOOP"]


def test_departures_complete_trips_announced_only_at_their_first_stop(network):
    """T1 : Mosson 8 h 00, Comédie 8 h 10, Gare 8 h 20."""
    def at(station, *stops, **trip):
        update = trip_update("T1", "1", *stops)
        for name, value in trip.items():
            setattr(update.trip, name, value)
        found = realtime.departures(network.stations[station], {"T1": update}, network, NOW)
        return [(d["stop"], d["time"] - NOW, d["delay"], d["planned"]) for d in found]

    assert at("c1", ("a1", 300, 120)) == [("c1", 900, 120, True)]  # le retard est déjà dans l'heure
    assert at("a1", ("a1", 300, 0)) == [("a1", 300, 0, False)]  # annoncé par la TaM
    assert at("g1", ("a1", 300, 0)) == []  # au terminus, on ne monte pas
    assert at("c1", ("a1", -60, 0)) == [("c1", 540, 0, True)]  # vient de partir
    assert at("c1", ("a1", -300, 0)) == []  # jamais parti
    assert at("c1", ("g1", 300, 0)) == []  # seul arrêt restant d'une course presque finie
    assert at("c1", ("a1", 0, 0), ("c1", 700, 100)) == [("c1", 700, 100, False)]
    assert at("c1", ("a1", 300, 0), schedule_relationship=pb.TripDescriptor.CANCELED) == []
    skipped = trip_update("T1", "1", ("a1", 300, 0))
    skipped.stop_time_update[0].schedule_relationship = pb.TripUpdate.StopTimeUpdate.SKIPPED
    assert realtime.departures(network.stations["c1"], {"T1": skipped}, network, NOW) == []


@pytest.mark.parametrize("times", [("08:00:00", ""), ("08:00:00", "07:00:00"), ("abc", "08:00:00")])
def test_unusable_timetable_gives_no_planned_calls(times):
    assert planned_calls([(i, "s", time) for i, time in enumerate(times)]) == (0, ())


def test_planned_calls_go_past_midnight():
    assert planned_calls([(1, "a", "23:55:00"), (2, "b", "24:05:30")]) == (86100, (("a", 0), ("b", 630)))


def vehicle_feed(*vehicles):
    feed = pb.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    for id_, trip_id, route_id, age in vehicles:
        v = feed.entity.add(id=id_).vehicle
        v.vehicle.id, v.trip.trip_id, v.trip.route_id = id_, trip_id, route_id
        v.position.latitude, v.position.longitude = 43.6, 3.88
        v.timestamp = NOW - age
    return feed


def test_vehicles_join_and_filter(network):
    feed = vehicle_feed(
        ("ok", "T1", "1", 10),
        ("unknown-trip", "?", "6", 10),
        ("unknown-line", "?", "999", 10),
        ("stale", "T1", "1", 3600),
    )
    updates = {"T1": trip_update("T1", "1", ("a1", -60, 0), ("c1", 60, 180))}
    result = {v["id"]: v for v in realtime.vehicles(feed, updates, network, NOW)}
    assert set(result) == {"ok", "unknown-trip"}
    assert result["ok"]["headsign"] == "Gare"
    assert result["ok"]["delay"] == 180  # celui du prochain arrêt, pas du précédent
    assert result["ok"]["bearing"] is None
    assert result["unknown-trip"]["delay"] is None


def test_expired_alerts_are_hidden(network):
    feed = pb.FeedMessage()
    for id_, end in (("past", NOW - 1), ("future", NOW + 1000)):
        alert = feed.entity.add(id=id_).alert
        alert.active_period.add(start=NOW - 1000, end=end)
        alert.informed_entity.add(route_id="1")
        alert.description_text.translation.add(text=" Déviation ", language="fr")
    result = realtime.alerts(feed, network, NOW)
    assert [(a["id"], a["text"], a["lines"]) for a in result] == [("future", "Déviation", ["1"])]


def test_fleet_numbers_are_unique_and_resolved():
    numbers = [n for spec, *_ in fleet.SERIES for n in fleet._numbers(spec)]
    assert len(numbers) == len(set(numbers))
    assert fleet.model_of("2101")["name"] == "Urbos 100X"
    assert fleet.model_of("234")["name"] == "Urbanway 12 GNV"
    assert fleet.model_of("233") is None  # retiré du service
    assert fleet.model_of("") is None
    assert fleet.model_of("2102")["black"] and not fleet.model_of("2103")["black"]
    trams = [m for n, m in fleet.MODELS.items() if n.startswith("2") and len(n) == 4]
    bustrams = [fleet.MODELS[str(n)] for n in range(701, 713)]
    assert all(m["livery"] for m in trams)  # aucune rame oubliée
    assert all(
        m["name"] == "Lion's City 12 E"
        and m["length"] == 12.2
        and m["livery"] == "ribbons"
        and not m["black"]
        for m in bustrams
    )
    painted = [n for spec in fleet.LIVERIES.values() for n in fleet._numbers(spec)]
    assert len(painted) == len(set(painted)) == len(trams) + len(bustrams)  # ni en double, ni inconnue
    assert {fleet.model_of(str(n))["maker"] for n in fleet._numbers(fleet.LIVERIES["black"])} == {
        "Alstom",
        "CAF",
    }


def test_vehicle_exposes_its_model(network):
    feed = vehicle_feed(("2001", "T1", "1", 10), ("99999", "T1", "1", 10))
    models = [v["model"] for v in realtime.vehicles(feed, {}, network, NOW)]
    assert models[0]["maker"] == "Alstom"
    assert models[1] is None


def test_trams_are_settled_in_the_same_order_whatever_the_feed_order(network, monkeypatch):
    seen = []
    monkeypatch.setattr(realtime, "give_way", lambda moves, now: seen.append([m.distance for m in moves]))
    monkeypatch.setattr(realtime, "take_turns", lambda moves, now: None)
    monkeypatch.setattr(
        realtime, "movement", lambda v, *_: Move(None, int(v.vehicle.id), NOW, []) if v.vehicle.id != "3" else None
    )
    monkeypatch.setattr(Move, "sample", lambda self, now: self.distance)
    entities = [("1", "T1", "1", 10), ("2", "T1", "1", 10), ("3", "T1", "1", 10)]
    for order in (entities, entities[::-1]):
        result = realtime.vehicles(vehicle_feed(*order), {}, network, NOW)
        assert [v["motion"] for v in result] == [int(e[0]) if e[0] != "3" else None for e in order]
    assert seen == [[1, 2], [1, 2]]


def test_the_browser_checks_that_pages_are_up_to_date():
    async def headers():
        from backend.main import app

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            return (await client.get("/style.css")).headers

    assert asyncio.run(headers())["cache-control"] == "no-cache"


def test_only_dated_tiles_are_kept_by_the_browser(tmp_path):
    from backend.main import Pages

    (tmp_path / "maquette/tiles/0_0").mkdir(parents=True)
    (tmp_path / "maquette/tiles/0_0/1-1.webp").write_bytes(b"x")

    async def cache(url):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=Pages(directory=tmp_path)), base_url="http://test") as client:
            return (await client.get(url)).headers["cache-control"]

    assert "immutable" in asyncio.run(cache("/maquette/tiles/0_0/1-1.webp?v=abc"))
    assert asyncio.run(cache("/maquette/tiles/0_0/1-1.webp")) == "no-cache"


def test_departures_name_the_real_terminus_way_and_variant():
    """Un terminus écrit de deux façons reste un seul terminus ; une boucle garde ses deux sens."""
    files = {
        **GTFS,
        "trips": "route_id,service_id,trip_id,trip_headsign,direction_id\n"
        "6,S,V1,Ch Gaulle Via Aig,0\n6,S,V2,Charles de Gaulle,0\n"
        "1,S,A,Lorca,0\n1,S,B,Lorca B,1\n",
        "stop_times": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
        "V1,08:00:00,08:00:00,c1,1\nV1,08:10:00,08:10:00,g1,2\n"
        "V2,08:00:00,08:00:00,c1,1\nV2,08:10:00,08:10:00,g1,2\n"
        "A,08:00:00,08:00:00,c1,1\nA,08:10:00,08:10:00,a1,2\n"
        "B,08:00:00,08:00:00,c2,1\nB,08:10:00,08:10:00,a1,2\n",
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, content in files.items():
            archive.writestr(f"{name}.txt", content)
    loop = load_network(buffer.getvalue())
    updates = {
        trip: trip_update(trip, line, (stop, offset, 0))
        for trip, line, stop, offset in [
            ("V1", "6", "c1", 60), ("V2", "6", "c1", 120), ("A", "1", "c1", 180), ("B", "1", "c2", 240)
        ]
    }
    result = realtime.departures(loop.stations["c1"], updates, loop, NOW)
    assert [(d["terminus"], d["way"], d["via"], d["stop"]) for d in result] == [
        ("Gare", None, "via Aiguelongue", "c1"),
        ("Gare", None, None, "c1"),
        ("Mosson", "A", None, "c1"),
        ("Mosson", "B", None, "c2"),
    ]
    # La lettre que la TaM oublie est ajoutée, celle qu'elle écrit n'est pas doublée.
    assert [d["headsign"] for d in result[2:]] == ["Lorca A", "Lorca B"]


@pytest.mark.parametrize(
    ("headsign", "expected"),
    [
        ("Occitanie - Aig", "via Aiguelongue"),
        ("Sablassou - Zi", "par la zone industrielle"),
        ("Grés Direct", "direct"),
        ("Charles de Gaulle", None),
        (None, None),
    ],
)
def test_variant_is_written_in_full(headsign, expected):
    assert realtime.variant(headsign) == expected


def test_a_station_is_split_where_its_lines_change_not_where_directions_do():
    def quay(north, east):
        return ("Place", 43.6 + north / 111_195, 3.88 + east / 80_527)

    stops = {
        "tramA": quay(0, 0), "tramB": quay(0, 10), "bus1": quay(0, 30),  # correspondance sur place
        "ouestA": quay(0, -100), "ouestB": quay(20, -100),
        "sudA": quay(-80, 0), "sudB": quay(-150, 0),  # les deux sens d'un même arrêt
    }
    served = {
        "tramA": {"2"}, "tramB": {"2"}, "bus1": {"35"}, "ouestA": {"13"}, "ouestB": {"13", "15"},
        "sudA": {"15", "16"}, "sudB": {"15", "16"},
    }
    (station,) = group_stations(stops, served, {"2"}).values()
    assert [(p.line_ids, sorted(p.stop_ids)) for p in station.places] == [
        ({"2", "35"}, ["bus1", "tramA", "tramB"]),
        ({"13", "15"}, ["ouestA", "ouestB"]),
        ({"15", "16"}, ["sudA", "sudB"]),
    ]
    assert station.places[0].lon == pytest.approx(3.88 + 5 / 80_527)  # posé sur le tram, sans compter le bus
    only_bus = {k: v for k, v in stops.items() if k.startswith("sud")}
    (simple,) = group_stations(only_bus, served, set()).values()
    assert simple.places == []


def test_a_bus_stopping_at_two_places_is_announced_at_both():
    places = [Place(0, 0, ["a"], {"15"}), Place(0, 0, ["b"], {"15", "16"})]
    station = Station("a", "Place", 0, 0, ["a", "b"], {"15", "16"}, places)
    calls = {"a": [("T1", 130)], "b": [("T1", 100), ("T2", 110)]}

    def departures_of(place):
        return [{"trip": t, "stop": s, "time": at, "delay": 0} for s in place.stop_ids for t, at in calls[s]]

    found = realtime.by_place(station, departures_of, limit=30)
    assert [(d["trip"], d["stop"], d.get("also")) for d in found] == [
        ("T1", "b", [{"stop": "a", "time": 130, "delay": 0}]),
        ("T2", "b", None),
    ]
    station.places = []
    assert len(realtime.by_place(station, departures_of, limit=30)) == 3
