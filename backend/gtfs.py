"""Données statiques du réseau : lignes, arrêts, courses (GTFS) et tracés des trams."""

import csv
import io
import json
import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from .download import open_zip
from .junctions import link_junctions
from .detours import LINES as DETOUR_LINES, without_detour
from .motion import MAX_STOP_OFFSET_M, Route, match_route, orient

# Deux quais de même nom sont regroupés s'ils sont à moins de cette distance.
STATION_RADIUS_M = 400
PLACE_RADIUS_M = 40  # quais si proches qu'on y change de ligne sans marcher
# Un mètre d'arrondi suffit pour un bus, pas pour deux voies de tram écartées de trois mètres.
TRACK_DIGITS = {"tram": 7, "bus": 5}


@dataclass
class Line:
    id: str
    name: str
    long_name: str
    mode: str
    vehicle: str
    color: str
    text_color: str
    paths: list = field(default_factory=list)


@dataclass
class Trip:
    line_id: str
    headsign: str
    route: Route | None = None  # parcours sur la voie, pour les trams et bustrams
    road: Route | None = None  # même chose pour un bus ; à part, car l'affluence s'appuie sur `route`
    terminus: str | None = None  # quai final ; None si la course revient à son point de départ
    block: str | None = None  # courses enchaînées dans la journée par un même véhicule
    way: str | None = None  # « A » ou « B » si les deux sens finissent au même terminus
    calls: tuple = ()  # (quai, secondes depuis le départ) prévus ; partagé entre courses identiques
    start: int = 0  # départ prévu, en secondes depuis le début du jour de service ; utile si `calls`
    service: str | None = None  # code des jours de circulation, voir `Network.services`


@dataclass
class Place:
    """Endroit d'un arrêt où s'arrêtent certaines de ses lignes."""

    lat: float
    lon: float
    stop_ids: list
    line_ids: set


@dataclass
class Station:
    id: str
    name: str
    lat: float
    lon: float
    stop_ids: list = field(default_factory=list)
    line_ids: set = field(default_factory=set)
    places: list = field(default_factory=list)  # vide si toutes les lignes s'arrêtent au même endroit


@dataclass
class Network:
    lines: dict
    trips: dict
    stop_names: dict
    stations: dict
    services: dict = field(default_factory=dict)  # {jour « AAAAMMJJ »: codes de service qui circulent}

    def to_json(self) -> dict:
        def ordered(line_ids):
            return [line.id for line in sorted((self.lines[i] for i in line_ids), key=line_sort_key)]

        def places(station):
            return [
                {"lat": round(p.lat, 6), "lon": round(p.lon, 6), "lines": ordered(p.line_ids), "quays": p.stop_ids}
                for p in station.places
            ]

        return {
            "lines": [
                {
                    "id": line.id,
                    "name": line.name,
                    "longName": line.long_name,
                    "mode": line.mode,
                    "vehicle": line.vehicle,
                    "color": line.color,
                    "textColor": line.text_color,
                    "paths": line.paths,
                }
                for line in sorted(self.lines.values(), key=line_sort_key)
            ],
            "stops": [
                {
                    "id": s.id,
                    "name": s.name,
                    "lat": round(s.lat, 6),
                    "lon": round(s.lon, 6),
                    "lines": ordered(s.line_ids),
                    **({"places": places(s)} if s.places else {}),
                }
                for s in self.stations.values()
            ],
        }


def line_sort_key(line: Line):
    number = int(line.name) if line.name.isdigit() else math.inf
    return (line.mode != "tram", line.vehicle != "tram", number, line.name)


def distance_m(lat1, lon1, lat2, lon2) -> float:
    """Distance approchée, suffisante à l'échelle d'une agglomération."""
    dx = math.radians(lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2))
    return 6_371_000 * math.hypot(dx, math.radians(lat2 - lat1))


def color(value: str | None, default: str) -> str:
    """Couleur CSS ; tout autre texte serait injecté tel quel dans le style des pages."""
    return "#" + (value if value and re.fullmatch(r"[0-9A-Fa-f]{6}", value) else default)


def planned_calls(sequence: list) -> tuple:
    """Départ en secondes, puis (quai, secondes depuis le départ) de chaque arrêt ; vide si un horaire est inutilisable."""
    times = []
    for _, _, text in sequence:
        found = re.fullmatch(r"(\d+):(\d\d):(\d\d)", (text or "").strip())
        if not found:
            return 0, ()
        hours, minutes, seconds = map(int, found.groups())
        times.append(hours * 3600 + minutes * 60 + seconds)
    if times != sorted(times):
        return 0, ()
    return times[0], tuple((stop_id, time - times[0]) for (_, stop_id, _), time in zip(sequence, times))


WAYS = {"0": "A", "1": "B"}  # codes de sens du GTFS, tels que la TaM les écrit sur la ligne 4


def name_ways(trips: dict, directions: dict, stop_names: dict) -> None:
    """Distingue les deux sens d'une ligne en boucle, qui finissent au même terminus.

    Selon la période, la TaM écrit « Garcia Lorca A » ou seulement « Garcia Lorca » : la lettre
    est alors ajoutée, sinon les deux sens seraient confondus.
    """
    names = defaultdict(lambda: defaultdict(set))  # {(ligne, terminus): {sens: noms sans lettre}}
    for trip_id, trip in trips.items():
        if trip.terminus:
            name = re.sub(r"( Sens)? [AB]$", "", trip.headsign)
            names[trip.line_id, stop_names[trip.terminus]][directions[trip_id]].add(name)
    for trip_id, trip in trips.items():
        if not trip.terminus:
            continue
        by_way = names[trip.line_id, stop_names[trip.terminus]]
        if len(by_way) > 1 and set.intersection(*by_way.values()):
            trip.way = WAYS.get(directions[trip_id])
            if trip.way and not trip.headsign.endswith(f" {trip.way}"):
                trip.headsign = f"{trip.headsign} {trip.way}"


def load_network(
    gtfs_zip: bytes,
    tram_geojson: bytes | None = None,
    bus_geojson: bytes | None = None,
    *,
    bustram_geojson: bytes | None = None,
) -> Network:
    with open_zip(gtfs_zip) as archive:

        def rows(name):
            with archive.open(f"{name}.txt") as f:
                yield from csv.DictReader(io.TextIOWrapper(f, "utf-8-sig"))

        lines = {}
        for r in rows("routes"):
            mode = "tram" if r["route_type"] == "0" else "bus"
            lines[r["route_id"]] = Line(
                id=r["route_id"],
                name=r["route_short_name"],
                long_name=r["route_long_name"],
                mode=mode,
                vehicle=mode,
                color=color(r.get("route_color"), "555555"),
                text_color=color(r.get("route_text_color"), "FFFFFF"),
            )

        trips, directions = {}, {}
        for r in rows("trips"):
            trips[r["trip_id"]] = Trip(
                r["route_id"], r["trip_headsign"], block=r.get("block_id") or None, service=r.get("service_id")
            )
            directions[r["trip_id"]] = r["direction_id"]

        stops = {
            r["stop_id"]: (r["stop_name"].strip(), float(r["stop_lat"]), float(r["stop_lon"]))
            for r in rows("stops")
            if r["stop_lat"] and r["stop_lon"]
        }

        services = defaultdict(set)
        if "calendar_dates.txt" in archive.namelist():
            for r in rows("calendar_dates"):
                if r["exception_type"] == "1":
                    services[r["date"]].add(r["service_id"])

        sequences = defaultdict(list)
        for r in rows("stop_times"):
            sequences[r["trip_id"]].append(
                (int(r["stop_sequence"]), r["stop_id"], r.get("departure_time"))
            )

    # Les lignes décrites par le fichier Bustram sont hissées au rang des trams avant le calage.
    bustram_tracks = (
        parse_tracks(bustram_geojson, TRACK_DIGITS["tram"]) if bustram_geojson else {}
    )
    for line in lines.values():
        if line.name in bustram_tracks:
            line.mode = "tram"
            line.vehicle = "bustram"

    # Parcours le plus fréquent de chaque ligne et sens, et lignes desservant chaque quai.
    patterns = defaultdict(Counter)
    stop_lines = defaultdict(set)
    tram_trips, bus_trips = defaultdict(list), defaultdict(list)
    shared = {}  # des milliers de courses ont les mêmes temps de trajet : une seule copie
    for trip_id, sequence in sequences.items():
        trip = trips.get(trip_id)
        if trip is None:
            continue
        sequence = sorted(call for call in sequence if call[1] in stops)
        pattern = tuple(stop_id for _, stop_id, _ in sequence)
        if not pattern:
            continue
        trip.start, calls = planned_calls(sequence)
        trip.calls = shared.setdefault(calls, calls)
        if pattern[0] != pattern[-1]:
            trip.terminus = pattern[-1]
        patterns[trip.line_id, directions[trip_id]][pattern] += 1
        by_pattern = tram_trips if lines[trip.line_id].mode == "tram" else bus_trips
        by_pattern[trip.line_id, pattern].append(trip)
    name_ways(trips, directions, {stop_id: name for stop_id, (name, _, _) in stops.items()})
    for (line_id, _), counter in patterns.items():
        for pattern in counter:
            for stop_id in pattern:
                stop_lines[stop_id].add(line_id)

    # Le GTFS n'a pas de shapes.txt : tracé officiel de la Métropole, sinon d'arrêt en arrêt.
    tracks = {
        "tram": parse_tracks(tram_geojson, TRACK_DIGITS["tram"]) if tram_geojson else {},
        "bustram": bustram_tracks,
        "bus": parse_tracks(bus_geojson, TRACK_DIGITS["bus"]) if bus_geojson else {},
    }
    for line in lines.values():
        line.paths = tracks[line.vehicle].get(line.name, [])
    drawn = {line.id for line in lines.values() if line.paths}
    for (line_id, _), counter in patterns.items():
        line = lines[line_id]
        if line_id in drawn:
            continue
        pattern = counter.most_common(1)[0][0]
        line.paths.append(
            [[round(stops[s][2], 5), round(stops[s][1], 5)] for s in pattern]
        )

    assign_routes(lines, stops, tram_trips)
    # Sans tracé officiel, la ligne est droite d'un arrêt à l'autre : un bus ne peut pas la suivre.
    bus_trips = {key: found for key, found in bus_trips.items() if key[0] in drawn}
    assign_roads(lines, stops, bus_trips)

    return Network(
        lines=lines,
        trips=trips,
        stop_names={stop_id: name for stop_id, (name, _, _) in stops.items()},
        stations=group_stations(stops, stop_lines, {line.id for line in lines.values() if line.mode == "tram"}),
        services=dict(services),
    )


def assign_routes(lines: dict, stops: dict, tram_trips: dict) -> None:
    """Cale chaque course de tram ou de bustram sur sa voie."""
    used = {}  # voies suivies par au moins une course de tram
    for line_id, trips, route in match_trips(lines, stops, tram_trips):
        for trip in trips:
            trip.route = route
        if route and lines[line_id].vehicle == "tram":
            used[id(route.track)] = route.track
    link_junctions(list(used.values()))


def assign_roads(lines: dict, stops: dict, bus_trips: dict) -> None:
    """Cale chaque course de bus sur le tracé de sa ligne."""
    found = list(match_trips(lines, stops, bus_trips))
    served = defaultdict(set)  # distances de tous les arrêts desservis sur une voie
    for line_id, _, route in found:
        if route and lines[line_id].name in DETOUR_LINES:
            served[id(route.track)].update(distance for _, distance in route.stops)
    for _, trips, route in found:
        if route and id(route.track) in served:
            route = without_detour(route, served[id(route.track)])
        for trip in trips:
            trip.road = route


def match_trips(lines: dict, stops: dict, by_pattern: dict):
    """(ligne, courses, parcours ou None), calculé une seule fois par suite d'arrêts."""
    tracks = {
        line_id: orient(lines[line_id].paths, single_track=lines[line_id].vehicle == "tram")
        for line_id in {line_id for line_id, _ in by_pattern}
    }
    passes = {}

    def project(track, stop_id):
        key = (id(track), stop_id)
        if key not in passes:
            _, lat, lon = stops[stop_id]
            passes[key] = track.project(lat, lon, MAX_STOP_OFFSET_M)
        return passes[key]

    for (line_id, pattern), trips in by_pattern.items():
        yield line_id, trips, match_route(pattern, tracks[line_id], project)


def line_name(properties: dict) -> str:
    """Le fichier Bustram n'a pas de numéro de ligne : il est dans « Bustram A Place… »."""
    if "num_exploitation" in properties:
        return str(properties["num_exploitation"])
    found = re.match(r"Bustram (\w+)", properties.get("nom_ligne") or "")
    return found[1] if found else ""


def check_tracks(geojson: bytes, previous: bytes | None = None) -> None:
    """Refuse un fichier de tracés inutilisable, ou vide alors que le précédent ne l'était pas."""
    tracks = parse_tracks(geojson, TRACK_DIGITS["tram"])
    for paths in tracks.values():
        for path in paths:
            if len(path) < 2 or not all(math.isfinite(x) for point in path for x in point):
                raise ValueError("Tracé invalide")
    if not tracks and previous is not None and parse_tracks(previous, TRACK_DIGITS["tram"]):
        raise ValueError("Fichier de tracés vide")


def parse_tracks(geojson: bytes, digits: int) -> dict:
    tracks = defaultdict(list)
    for feature in json.loads(geojson)["features"]:
        geometry = feature["geometry"]
        if geometry["type"] == "LineString":
            name = line_name(feature["properties"])
            if name:
                tracks[name].append(
                    [[round(lon, digits), round(lat, digits)] for lon, lat, *_ in geometry["coordinates"]]
                )
    return dict(tracks)


def group_stations(stops: dict, stop_lines: dict, trams: set = frozenset()) -> dict:
    """Regroupe les quais d'un même arrêt ; ignore ceux qu'aucune ligne ne dessert."""
    by_name = defaultdict(list)
    for stop_id in sorted(stops):
        if stop_id not in stop_lines:
            continue
        name, lat, lon = stops[stop_id]
        for station in by_name[name]:
            if distance_m(lat, lon, station.lat, station.lon) < STATION_RADIUS_M:
                break
        else:
            station = Station(stop_id, name, lat, lon)
            by_name[name].append(station)
        station.stop_ids.append(stop_id)
        station.line_ids |= stop_lines[stop_id]

    stations = {}
    for group in by_name.values():
        for station in group:
            count = len(station.stop_ids)
            station.lat = sum(stops[s][1] for s in station.stop_ids) / count
            station.lon = sum(stops[s][2] for s in station.stop_ids) / count
            station.places = split_places(station.stop_ids, stops, stop_lines, trams)
            stations[station.id] = station
    return stations


def split_places(stop_ids: list, stops: dict, stop_lines: dict, trams: set) -> list:
    """Endroits d'un arrêt dont les lignes diffèrent, tram d'abord ; vide s'il n'y en a qu'un.

    Les deux sens d'une même ligne restent ensemble, même de part et d'autre d'une place.
    """
    groups = []
    for stop_id in stop_ids:
        _, lat, lon = stops[stop_id]
        near = [g for g in groups if any(distance_m(lat, lon, *stops[other][1:]) <= PLACE_RADIUS_M for other in g)]
        groups = [g for g in groups if g not in near] + [[*(s for g in near for s in g), stop_id]]
    served = [(group, set().union(*(stop_lines[s] for s in group))) for group in groups]
    places = []
    for group, line_ids in sorted(served, key=lambda g: -len(g[1])):
        same = next((p for p in places if line_ids <= p.line_ids), None)
        if same:
            same.stop_ids += group
        else:
            places.append(Place(0, 0, group, line_ids))
    if len(places) < 2:
        return []
    for place in places:
        # Le tram a sa station ; l'arrêt de bus d'en face ne doit pas la déplacer.
        quays = [s for s in place.stop_ids if stop_lines[s] & trams] or place.stop_ids
        place.lat = sum(stops[s][1] for s in quays) / len(quays)
        place.lon = sum(stops[s][2] for s in quays) / len(quays)
    return sorted(places, key=lambda p: (not p.line_ids & trams, -len(p.line_ids)))
