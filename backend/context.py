"""Ce qui modifie la demande un jour donné : trains, événements et météo.

Chaque source est facultative : si elle manque, la demande reste celle d'un jour ordinaire.
"""

import csv
import io
import json
import zipfile
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timezone
from math import prod

from .ridership import BANDS, PARIS, Ridership, service_time

SNCF_GTFS_URL = (
    "https://eu.ftp.opendatasoft.com/sncf/plandata/Export_OpenData_SNCF_GTFS_NewTripId.zip"
)
SNCF_UPDATES_URL = "https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-trip-updates"
WEATHER_URL = "https://api.open-meteo.com/v1/forecast"
WEATHER_PARAMS = {
    "latitude": 43.61,
    "longitude": 3.88,
    "hourly": "temperature_2m,precipitation,wind_gusts_10m",
    "timezone": "Europe/Paris",
    "timeformat": "unixtime",
    "past_days": 1,
    "forecast_days": 2,
}

# Gare SNCF -> arrêts de tram qui la desservent.
RAIL_STOPS = {
    "87773002": ("garestroch", "garestrochrepublique"),
    "87688887": ("garesuddefrance",),
}
# Part des voyageurs de l'arrêt qui prennent le train : (montées, descentes).
# Saint-Roch : enquête 2015. Sud de France : hypothèse, l'arrêt est postérieur.
RAIL_SHARE = {
    "garestroch": (0.14, 0.17),
    "garestrochrepublique": (0.14, 0.17),
    "garesuddefrance": (0.5, 0.5),
}

# --- Hypothèses, à ajuster avec des observations. ---
TRAIN_WEIGHTS = {"TGV": 3, "OUIGO": 3, "INTERCITES": 2, "Car": 0.3}  # 1 pour un TER
AFTER_TRAIN_MIN = (3, 6, 15)  # du quai SNCF au quai de tram : début, pic, fin
BEFORE_TRAIN_MIN = (50, 30, 12)  # montée dans le tram avant le départ du train
BEFORE_EVENT_MIN = (110, 50, 10)
AFTER_EVENT_MIN = (0, 15, 50)
STAY_MIN = 75  # durée d'une visite de marché ou de foire
RAIN, HEAVY_RAIN, HEAT, STORM = 1.05, 1.10, 0.95, 0.90
# ---


@dataclass(frozen=True)
class Train:
    trip_id: str
    station: str
    arrival: float | None  # None au départ de la ligne
    departure: float | None  # None au terminus
    weight: float


class Surge:
    """Un afflux de `count` voyageurs, triangulaire : début, pic, fin."""

    def __init__(self, count: float, start: float, peak: float, end: float):
        self.count, self.start, self.peak, self.end = count, start, peak, end

    def _share(self, time: float) -> float:
        if time <= self.start:
            return 0.0
        if time >= self.end:
            return 1.0
        width = self.end - self.start
        if time < self.peak:
            return (time - self.start) ** 2 / (width * (self.peak - self.start))
        return 1 - (self.end - time) ** 2 / (width * (self.end - self.peak))

    def between(self, start: float, end: float) -> float:
        return self.count * (self._share(end) - self._share(start))


def event_times(event, back: bool) -> tuple:
    """Début, pic et fin de l'arrivée du public, ou de son retour."""
    if event.lasting:
        stay = STAY_MIN * 60
        busiest = event.start + 0.6 * (event.end - event.start)
        if back:
            return event.start + stay / 2, max(busiest, event.start + stay) + stay / 2, event.end + 1800
        return event.start - 1800, busiest, event.end - 1800
    if back:
        return tuple(event.end + m * 60 for m in AFTER_EVENT_MIN)
    return tuple(event.start - m * 60 for m in BEFORE_EVENT_MIN)


# ---------- Lecture des sources ----------


def parse_trains(content: bytes, days: list) -> dict:
    """{jour: [Train]} pour les gares de Montpellier."""
    with zipfile.ZipFile(io.BytesIO(content)) as archive:

        def rows(name, keep):
            with archive.open(f"{name}.txt") as f:
                lines = io.TextIOWrapper(f, "utf-8-sig")
                header = next(lines)
                yield from csv.DictReader([header, *(line for line in lines if keep(line))])

        codes = tuple(RAIL_STOPS)
        calls = list(rows("stop_times", lambda line: any(c in line for c in codes)))
        # Le code peut aussi figurer dans l'identifiant de la course : on vérifie l'arrêt.
        calls = [c for c in calls if c["stop_id"].endswith(codes)]
        wanted = {c["trip_id"] for c in calls}
        services = {
            r["trip_id"]: r["service_id"]
            for r in rows("trips", lambda line: True)
            if r["trip_id"] in wanted
        }
        dates = {day.strftime("%Y%m%d"): day for day in days}
        running = defaultdict(set)
        for r in rows("calendar_dates", lambda line: any(d in line for d in dates)):
            if r["exception_type"] == "1" and r["date"] in dates:
                running[dates[r["date"]]].add(r["service_id"])

    def clock(day, text):
        hours, minutes, seconds = map(int, text.split(":"))
        midnight = datetime(day.year, day.month, day.day, tzinfo=PARIS).timestamp()
        return midnight + hours * 3600 + minutes * 60 + seconds

    return {
        day: [
            Train(
                c["trip_id"],
                c["stop_id"][-8:],
                None if c["drop_off_type"] == "1" else clock(day, c["arrival_time"]),
                None if c["pickup_type"] == "1" else clock(day, c["departure_time"]),
                next((w for kind, w in TRAIN_WEIGHTS.items() if kind in c["stop_id"]), 1),
            )
            for c in calls
            if services.get(c["trip_id"]) in running[day]
        ]
        for day in days
    }


def apply_delays(trains: list, feed, canceled: int) -> list:
    """Heures réelles, sans les trains supprimés."""
    updates = {}
    for entity in feed.entity:
        if entity.HasField("trip_update"):
            trip = entity.trip_update.trip
            updates[trip.trip_id, trip.start_date] = entity.trip_update
    result = []
    for train in trains:
        day = datetime.fromtimestamp(train.arrival or train.departure, PARIS).strftime("%Y%m%d")
        update = updates.get((train.trip_id, day)) or updates.get((train.trip_id, ""))
        if update is None:
            result.append(train)
            continue
        if update.trip.schedule_relationship == canceled:
            continue
        stop = next(
            (s for s in update.stop_time_update if s.stop_id.endswith(train.station)), None
        )
        arrival, departure = train.arrival, train.departure
        if stop is not None:
            if stop.schedule_relationship == stop.SKIPPED:
                continue
            arrival = arrival and (stop.arrival.time or arrival + stop.arrival.delay)
            departure = departure and (stop.departure.time or departure + stop.departure.delay)
        result.append(Train(train.trip_id, train.station, arrival, departure, train.weight))
    return result


def parse_weather(content: bytes) -> dict:
    """{heure pleine: (coefficient, raison ou None)}"""
    hourly = json.loads(content)["hourly"]
    factors = {}
    for time, heat, rain, gusts in zip(
        hourly["time"],
        hourly["temperature_2m"],
        hourly["precipitation"],
        hourly["wind_gusts_10m"],
    ):
        effects = []
        if rain is not None and rain >= 0.3:
            effects.append((HEAVY_RAIN, "forte pluie") if rain >= 4 else (RAIN, "pluie"))
        if heat is not None and heat >= 34:
            effects.append((HEAT, "forte chaleur"))
        if gusts is not None and gusts >= 80:
            effects.append((STORM, "vent violent"))
        reasons = ", ".join(reason for _, reason in effects).capitalize()
        factors[time] = prod(factor for factor, _ in effects), reasons or None
    return factors


def weather_rows(content: bytes) -> list:
    """Lignes (heure UTC, température, précipitations, rafales) pour PostgreSQL."""
    hourly = json.loads(content)["hourly"]
    return [
        (datetime.fromtimestamp(t, timezone.utc), heat, rain, gusts)
        for t, heat, rain, gusts in zip(
            hourly["time"],
            hourly["temperature_2m"],
            hourly["precipitation"],
            hourly["wind_gusts_10m"],
        )
    ]


# ---------- Effet sur la demande ----------


class Context:
    def __init__(self):
        self.events = []
        self.weather = {}
        self.rail = {}  # {(arrêt, 0 montée ou 1 descente): cumul par minute}
        self.midnight = 0.0

    def set_trains(self, trains: list, day: date) -> None:
        """Regroupe les voyageurs du rail autour des trains, sans changer leur nombre."""
        midnight = datetime(day.year, day.month, day.day, tzinfo=PARIS).timestamp()
        first, last = int(BANDS[0] * 60), int(BANDS[-1] * 60)
        rail = {}
        for station, stops in RAIL_STOPS.items():
            for side in (0, 1):
                surges = []
                for train in trains:
                    time = train.departure if side else train.arrival
                    if train.station != station or time is None:
                        continue
                    if side:
                        early, peak, late = (time - m * 60 for m in BEFORE_TRAIN_MIN)
                    else:
                        early, peak, late = (time + m * 60 for m in AFTER_TRAIN_MIN)
                    surges.append(Surge(train.weight, early, peak, late))
                flow = [
                    sum(
                        s.between(midnight + m * 60, midnight + (m + 1) * 60)
                        for s in surges
                        if s.start < midnight + (m + 1) * 60 and s.end > midnight + m * 60
                    )
                    for m in range(first, last)
                ]
                cumulated = [0.0]
                for start, end in zip(BANDS, BANDS[1:]):
                    part = flow[int(start * 60) - first : int(end * 60) - first]
                    mean = sum(part) / len(part)
                    for value in part:
                        cumulated.append(cumulated[-1] + (value / mean if mean else 1) * 60)
                for stop in stops:
                    rail[stop, side] = cumulated
        self.rail, self.midnight = rail, midnight

    def _rail_time(self, key: tuple, start: float, end: float) -> float:
        """Durée pondérée par l'intensité du rail ; égale à la durée réelle en moyenne."""
        cumulated = self.rail[key]

        def at(time):
            minute = (time - self.midnight) / 60 - BANDS[0] * 60
            minute = min(max(minute, 0), len(cumulated) - 1)
            low = min(int(minute), len(cumulated) - 2)
            return cumulated[low] + (cumulated[low + 1] - cumulated[low]) * (minute - low)

        return at(end) - at(start)

    def rail_duration(self, origin: str, target: str, start: float, end: float) -> float:
        """Durée allongée quand des trains arrivent ou vont partir, raccourcie sinon."""
        duration = end - start
        for key in ((origin, 0), (target, 1)):
            inside = start >= self.midnight + BANDS[0] * 3600 and end <= self.midnight + BANDS[-1] * 3600
            if key in self.rail and inside:
                share = RAIL_SHARE[key[0]][key[1]]
                duration += share * (self._rail_time(key, start, end) - (end - start))
        return max(0.0, duration)

    def weather_factor(self, start: float, end: float) -> float:
        return self._weather_at((start + end) / 2)[0]

    def weather_reason(self, now: float) -> str | None:
        return self._weather_at(now)[1]

    def _weather_at(self, time: float) -> tuple:
        return self.weather.get(int(time // 3600 * 3600), (1.0, None))

    def surges(self, ridership: Ridership) -> dict:
        """{(ligne, montée, descente): [Surge]} pour le public des événements."""
        result = defaultdict(list)
        for event in self.events:
            crowd = event.crowd
            if event.lasting:
                crowd = max(0.0, crowd - self._seasonal_extra(ridership, event))
            for back in (False, True):
                # Le public se répartit comme les voyageurs habituels de ces arrêts.
                pairs = [
                    (line, a, b, sum(map(sum, counts)))
                    for line, trips in ridership.trips.items()
                    for a, b, counts in trips
                    if (a if back else b) in event.stops and (b if back else a) not in event.stops
                ]
                total = sum(p[3] for p in pairs)
                times = event_times(event, back)
                for line, a, b, count in pairs:
                    if count:
                        result[line, a, b].append(Surge(crowd * count / total, *times))
        return result

    @staticmethod
    def _seasonal_extra(ridership: Ridership, event) -> float:
        """Visiteurs déjà comptés : la hausse des sorties et achats à cette date, vers ces arrêts."""
        day = service_time(event.start)[0]
        factors = zip(ridership.day_factors(day), ridership.season_factors(day))
        rises = [kind * max(0.0, season - 1) for kind, season in factors]
        return sum(
            rise * sum(count)
            for trips in ridership.trips.values()
            for _, target, counts in trips
            if target in event.stops
            for rise, count in zip(rises, counts)
        )

    def current_events(self, ridership: Ridership, now: float) -> list:
        """Événements du jour de service qui ne sont pas encore terminés, avec leurs lignes."""
        day = service_time(now)[0]
        result = []
        for event in self.events:
            first, last = event_times(event, False)[0], event_times(event, True)[2]
            finished = last < now
            if finished or service_time(event.start)[0] != day:
                continue
            lines = [
                line
                for line, trips in ridership.trips.items()
                if any(a in event.stops or b in event.stops for a, b, *_ in trips)
            ]
            result.append(
                {
                    "title": event.title,
                    "venue": event.venue,
                    "stops": event.stops,
                    "lasting": event.lasting,
                    "lines": lines,
                    "start": event.start,
                    "end": event.end,
                    # Le public est dans les trams en ce moment.
                    "active": first <= now and (event.lasting or not event.start < now < event.end),
                }
            )
        return result
