import asyncio
import io
import json
import zipfile

import httpx
import pytest
from google.transit import gtfs_realtime_pb2 as pb

from backend import fleet, realtime
from backend.gtfs import load_network
from backend.sources import FeedUnavailable, LiveFeed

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
    bustram = json.dumps(track).replace('"num_exploitation": 6', '"nom_ligne": "Bustram 6 Nord > Sud"')
    assert load_network(make_zip(), None, None, bustram.encode()).lines["6"].paths == network.lines["6"].paths
    assert network.lines["1"].paths  # le tram, lui, reste tracé d'arrêt en arrêt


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


def test_live_feed_shares_calls_and_survives_outage():
    async def scenario():
        calls, broken = 0, False

        def handler(request):
            nonlocal calls
            calls += 1
            return httpx.Response(500 if broken else 200, content=b"ok")

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            feed = LiveFeed(client, "http://tam/feed", bytes.decode, ttl=60, max_stale=300)
            assert await asyncio.gather(*(feed.get() for _ in range(20))) == ["ok"] * 20
            assert calls == 1

            broken = True
            feed.tried_at -= 61
            assert await feed.get() == "ok"  # panne : dernière valeur connue
            assert calls == 2

            feed.fetched_at -= 301
            with pytest.raises(FeedUnavailable):
                await feed.get()

    asyncio.run(scenario())


def test_fleet_numbers_are_unique_and_resolved():
    numbers = [n for spec, *_ in fleet.SERIES for n in fleet._numbers(spec)]
    assert len(numbers) == len(set(numbers))
    assert fleet.model_of("2101")["name"] == "Urbos 100X"
    assert fleet.model_of("234")["name"] == "Urbanway 12 GNV"
    assert fleet.model_of("233") is None  # retiré du service
    assert fleet.model_of("") is None
    assert fleet.model_of("2102")["black"] and not fleet.model_of("2103")["black"]
    trams = [m for n, m in fleet.MODELS.items() if n.startswith("2") and len(n) == 4]
    assert all(m["livery"] for m in trams)  # aucune rame oubliée
    painted = [n for spec in fleet.LIVERIES.values() for n in fleet._numbers(spec)]
    assert len(painted) == len(set(painted)) == len(trams)  # ni en double, ni inconnue
    assert {fleet.model_of(str(n))["maker"] for n in fleet._numbers(fleet.LIVERIES["black"])} == {
        "Alstom",
        "CAF",
    }


def test_vehicle_exposes_its_model(network):
    feed = vehicle_feed(("2001", "T1", "1", 10), ("99999", "T1", "1", 10))
    models = [v["model"] for v in realtime.vehicles(feed, {}, network, NOW)]
    assert models[0]["maker"] == "Alstom"
    assert models[1] is None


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
