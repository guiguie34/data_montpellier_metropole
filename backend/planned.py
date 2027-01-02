"""Départs prévus des lignes que la TaM ne publie pas dans son flux en direct."""

from collections import defaultdict
from datetime import datetime, timedelta

from .gtfs import Network
from .history import planned_moment
from .realtime import CANCELED, variant
from .ridership import PARIS

WINDOW_S = 2 * 3600
# La TaM publie parfois le bus sous un numéro de course inconnu : à cet écart, c'est sans doute le même.
SAME_BUS_S = 10 * 60


def silent_calls(trip_updates: dict, network: Network, now: float) -> dict:
    """{quai: [(heure, course)]} des prochains passages prévus, pour les seules lignes sans aucune course suivie.

    Sur une ligne suivie, une course absente du flux peut être supprimée : elle n'est pas annoncée.
    """
    followed = {
        network.trips[trip_id].line_id
        for trip_id, update in trip_updates.items()
        if trip_id in network.trips and update.trip.schedule_relationship != CANCELED
    }
    today = datetime.fromtimestamp(now, PARIS).date()
    # La veille pour les courses d'après minuit, le lendemain pour les premières du matin.
    days = [today + timedelta(days=n) for n in (-1, 0, 1)]
    midnights = [(planned_moment(day, 0).timestamp(), network.services.get(day.strftime("%Y%m%d"), ())) for day in days]
    calls = defaultdict(list)
    for trip_id, trip in network.trips.items():
        if trip.line_id in followed or trip_id in trip_updates or not trip.calls:
            continue
        for midnight, services in midnights:
            start = midnight + trip.start
            if trip.service not in services or start > now + WINDOW_S or start + trip.calls[-1][1] < now:
                continue
            for stop_id, offset in trip.calls[:-1]:  # au terminus, on ne monte pas
                if now <= start + offset <= now + WINDOW_S:
                    calls[stop_id].append((int(start + offset), trip_id))
    return calls


def complete(departures: list, station, calls: dict, network: Network, limit: int) -> list:
    """Ajoute aux départs annoncés d'un arrêt ceux des lignes sans direct, marqués `untracked`."""
    first = {}  # une course peut desservir deux quais du même arrêt : le premier passage suffit
    for stop_id in station.stop_ids:
        for time, trip_id in calls.get(stop_id, ()):
            if trip_id not in first or time < first[trip_id][0]:
                first[trip_id] = (time, stop_id)
    added = []
    for trip_id, (time, stop_id) in first.items():
        trip = network.trips[trip_id]
        if any(
            d["line"] == trip.line_id and d["stop"] == stop_id and abs(d["time"] - time) <= SAME_BUS_S
            for d in departures
        ):
            continue
        added.append(
            {
                "line": trip.line_id,
                "trip": trip_id,
                "headsign": trip.headsign,
                "terminus": network.stop_names.get(trip.terminus),
                "way": trip.way,
                "via": variant(trip.headsign),
                "stop": stop_id,
                "time": time,
                "delay": None,
                "planned": True,
                "untracked": True,
            }
        )
    return sorted(departures + added, key=lambda d: d["time"])[:limit]
