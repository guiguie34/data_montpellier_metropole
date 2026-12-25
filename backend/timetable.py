"""Horaires prévus d'une journée, tenus assez courts pour que le navigateur calcule les trajets."""

import csv
import io
import zipfile
from collections import defaultdict
from datetime import date

from .gtfs import Network


def minutes(clock: str) -> int:
    """« 25:10:00 » donne 1510 : après minuit, la journée de service continue."""
    hours, rest, _ = clock.split(":")
    return int(hours) * 60 + int(rest)


def timetable(gtfs_zip: bytes, network: Network, day: date) -> dict:
    """Courses du jour : pour chacune, sa suite d'arrêts, son départ et les minutes entre arrêts."""
    with zipfile.ZipFile(io.BytesIO(gtfs_zip)) as archive:

        def rows(name):
            with archive.open(f"{name}.txt") as f:
                yield from csv.DictReader(io.TextIOWrapper(f, "utf-8-sig"))

        wanted = day.strftime("%Y%m%d")
        services = {
            r["service_id"]
            for r in rows("calendar_dates")
            if r["date"] == wanted and r["exception_type"] == "1"
        }
        running = {r["trip_id"]: r["route_id"] for r in rows("trips") if r["service_id"] in services}
        stations = list(network.stations.values())
        station_of = {stop: i for i, s in enumerate(stations) for stop in s.stop_ids}
        passages = defaultdict(list)
        for r in rows("stop_times"):
            if r["trip_id"] in running and r["stop_id"] in station_of and r["departure_time"]:
                passages[r["trip_id"]].append(
                    (int(r["stop_sequence"]), station_of[r["stop_id"]], minutes(r["departure_time"]))
                )

    patterns, trips = {}, []
    for trip_id, passed in passages.items():
        passed.sort()
        key = running[trip_id], tuple(station for _, station, _ in passed)
        times = [time for *_, time in passed]
        trips.append(
            [patterns.setdefault(key, len(patterns)), times[0], *(b - a for a, b in zip(times, times[1:]))]
        )
    return {
        "date": day.isoformat(),
        "stations": [
            {
                "name": s.name,
                "lat": round(s.lat, 6),
                "lon": round(s.lon, 6),
                "tram": any(network.lines[i].mode == "tram" for i in s.line_ids),
            }
            for s in stations
        ],
        "patterns": [{"line": line, "stops": list(stops)} for line, stops in patterns],
        "trips": sorted(trips, key=lambda t: t[1]),
    }
