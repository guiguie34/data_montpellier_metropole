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

from .parameters import DEFAULTS, ContextParams, Parameters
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

# Gares SNCF et parts par défaut (modifiables en base dans `rail_stations`).
RAIL_STOPS = dict(DEFAULTS.rail_stops)
RAIL_SHARE = dict(DEFAULTS.rail_share)

# --- Hypothèses par défaut (modifiables en base dans `settings`, domaine `context.*`). ---
TRAIN_WEIGHTS = dict(DEFAULTS.context.train_weights)  # 1 pour un TER
AFTER_TRAIN_MIN = DEFAULTS.context.after_train_min
BEFORE_TRAIN_MIN = DEFAULTS.context.before_train_min
BEFORE_EVENT_MIN = DEFAULTS.context.before_event_min
AFTER_EVENT_MIN = DEFAULTS.context.after_event_min
STAY_MIN = DEFAULTS.context.stay_min
RAIN = DEFAULTS.context.rain
HEAVY_RAIN = DEFAULTS.context.heavy_rain
HEAT = DEFAULTS.context.heat
STORM = DEFAULTS.context.storm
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


def event_times(event, back: bool, params: ContextParams | None = None) -> tuple:
    """Début, pic et fin de l'arrivée du public, ou de son retour."""
    p = DEFAULTS.context if params is None else params
    if event.lasting:
        stay = p.stay_min * 60
        busiest = event.start + 0.6 * (event.end - event.start)
        if back:
            return event.start + stay / 2, max(busiest, event.start + stay) + stay / 2, event.end + 1800
        return event.start - 1800, busiest, event.end - 1800
    if back:
        return tuple(event.end + m * 60 for m in p.after_event_min)
    return tuple(event.start - m * 60 for m in p.before_event_min)


# ---------- Lecture des sources ----------


def parse_trains(content: bytes, days: list, params: Parameters | None = None) -> dict:
    """{jour: [Train]} pour les gares de Montpellier."""
    active = DEFAULTS if params is None else params
    train_weights = active.context.train_weights
    with zipfile.ZipFile(io.BytesIO(content)) as archive:

        def rows(name, keep):
            with archive.open(f"{name}.txt") as f:
                lines = io.TextIOWrapper(f, "utf-8-sig")
                header = next(lines)
                yield from csv.DictReader([header, *(line for line in lines if keep(line))])

        codes = tuple(active.rail_stops)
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

    def station_of(stop_id: str) -> str:
        return next(code for code in codes if stop_id.endswith(code))

    return {
        day: [
            Train(
                c["trip_id"],
                station_of(c["stop_id"]),
                None if c["drop_off_type"] == "1" else clock(day, c["arrival_time"]),
                None if c["pickup_type"] == "1" else clock(day, c["departure_time"]),
                next((w for kind, w in train_weights.items() if kind in c["stop_id"]), 1),
            )
            for c in calls
            if services.get(c["trip_id"]) in running[day]
        ]
        for day in days
    }


def _real_time(planned: float | None, event) -> float | None:
    """Heure réelle d'un train ; à plus d'un jour de l'heure prévue, c'est une erreur du flux."""
    if not planned:
        return planned
    real = event.time or planned + event.delay
    return real if abs(real - planned) <= 86400 else planned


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
            arrival = _real_time(arrival, stop.arrival)
            departure = _real_time(departure, stop.departure)
        result.append(Train(train.trip_id, train.station, arrival, departure, train.weight))
    return result


def parse_weather(content: bytes, params: ContextParams | None = None) -> dict:
    """{heure pleine: (coefficient, raison ou None)}"""
    p = DEFAULTS.context if params is None else params
    hourly = json.loads(content)["hourly"]
    factors = {}
    for time, heat, rain, gusts in zip(
        hourly["time"],
        hourly["temperature_2m"],
        hourly["precipitation"],
        hourly["wind_gusts_10m"],
    ):
        effects = []
        if rain is not None and rain >= p.rain_mm:
            effects.append((p.heavy_rain, "forte pluie") if rain >= p.heavy_rain_mm else (p.rain, "pluie"))
        if heat is not None and heat >= p.heat_c:
            effects.append((p.heat, "forte chaleur"))
        if gusts is not None and gusts >= p.storm_kmh:
            effects.append((p.storm, "vent violent"))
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


def build_rail(trains: list, day: date, params: Parameters | None = None) -> tuple[dict, float]:
    """Calcule les cumuls ferroviaires par minute et minuit Paris pour un jour donné."""
    active = DEFAULTS if params is None else params
    midnight = datetime(day.year, day.month, day.day, tzinfo=PARIS).timestamp()
    first, last = int(BANDS[0] * 60), int(BANDS[-1] * 60)
    rail = {}
    for station, stops in active.rail_stops.items():
        for side in (0, 1):
            surges = []
            for train in trains:
                time = train.departure if side else train.arrival
                if train.station != station or time is None:
                    continue
                if side:
                    early, peak, late = (time - m * 60 for m in active.context.before_train_min)
                else:
                    early, peak, late = (time + m * 60 for m in active.context.after_train_min)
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
    return rail, midnight


class Context:
    def __init__(self):
        self.events = []
        self.weather = {}
        self._rail_state = ({}, 0.0)  # ({(arrêt, 0 montée ou 1 descente): cumul}, minuit)

    @property
    def rail(self) -> dict:
        return self._rail_state[0]

    @rail.setter
    def rail(self, value: dict) -> None:
        self._rail_state = (value, self._rail_state[1])

    @property
    def midnight(self) -> float:
        return self._rail_state[1]

    @midnight.setter
    def midnight(self, value: float) -> None:
        self._rail_state = (self._rail_state[0], value)

    def set_rail(self, rail: dict, midnight: float) -> None:
        self._rail_state = (rail, midnight)

    def snapshot(self) -> "Context":
        """Copie légère et figée des références courantes pour un calcul dans un thread."""
        copy = Context()
        copy.events = list(self.events)
        copy.weather = self.weather
        copy._rail_state = self._rail_state
        return copy

    def set_trains(self, trains: list, day: date, params: Parameters | None = None) -> None:
        """Regroupe les voyageurs du rail autour des trains, sans changer leur nombre."""
        self._rail_state = build_rail(trains, day, params)

    def _rail_time(self, rail: dict, midnight: float, key: tuple, start: float, end: float) -> float:
        """Durée pondérée par l'intensité du rail ; égale à la durée réelle en moyenne."""
        cumulated = rail[key]

        def at(time):
            minute = (time - midnight) / 60 - BANDS[0] * 60
            minute = min(max(minute, 0), len(cumulated) - 1)
            low = min(int(minute), len(cumulated) - 2)
            return cumulated[low] + (cumulated[low + 1] - cumulated[low]) * (minute - low)

        return at(end) - at(start)

    def rail_duration(
        self,
        origin: str,
        target: str,
        start: float,
        end: float,
        params: Parameters | None = None,
    ) -> float:
        """Durée allongée quand des trains arrivent ou vont partir, raccourcie sinon."""
        rail_share = (DEFAULTS if params is None else params).rail_share
        rail, midnight = self._rail_state
        duration = end - start
        inside = start >= midnight + BANDS[0] * 3600 and end <= midnight + BANDS[-1] * 3600
        if not inside:
            return max(0.0, duration)
        for key in ((origin, 0), (target, 1)):
            if key in rail and key[0] in rail_share:
                share = rail_share[key[0]][key[1]]
                duration += share * (self._rail_time(rail, midnight, key, start, end) - (end - start))
        return max(0.0, duration)

    def weather_factor(self, start: float, end: float) -> float:
        return self._weather_at((start + end) / 2)[0]

    def weather_reason(self, now: float) -> str | None:
        return self._weather_at(now)[1]

    def _weather_at(self, time: float) -> tuple:
        return self.weather.get(int(time // 3600 * 3600), (1.0, None))

    def surges(self, ridership: Ridership, params: Parameters | None = None) -> dict:
        """{(ligne, montée, descente): [Surge]} pour le public des événements."""
        active = DEFAULTS if params is None else params
        result = defaultdict(list)
        for event in self.events:
            crowd = event.crowd
            if event.lasting:
                crowd = max(0.0, crowd - self._seasonal_extra(ridership, event, active))
            for back in (False, True):
                # Le public se répartit comme les voyageurs habituels de ces arrêts.
                pairs = [
                    (line, a, b, sum(map(sum, counts)))
                    for line, trips in ridership.trips.items()
                    for a, b, counts in trips
                    if (a if back else b) in event.stops and (b if back else a) not in event.stops
                ]
                total = sum(p[3] for p in pairs)
                times = event_times(event, back, params=active.context)
                for line, a, b, count in pairs:
                    if count:
                        result[line, a, b].append(Surge(crowd * count / total, *times))
        return result

    @staticmethod
    def _seasonal_extra(ridership: Ridership, event, params: Parameters | None = None) -> float:
        """Visiteurs déjà comptés : la hausse des sorties et achats à cette date, vers ces arrêts."""
        r_params = (DEFAULTS if params is None else params).ridership
        day = service_time(event.start)[0]
        factors = zip(
            ridership.day_factors(day, params=r_params),
            ridership.season_factors(day, params=r_params),
        )
        rises = [kind * max(0.0, season - 1) for kind, season in factors]
        return sum(
            rise * sum(count)
            for trips in ridership.trips.values()
            for _, target, counts in trips
            if target in event.stops
            for rise, count in zip(rises, counts)
        )

    def current_events(
        self,
        ridership: Ridership,
        now: float,
        params: Parameters | None = None,
    ) -> list:
        """Événements du jour de service qui ne sont pas encore terminés, avec leurs lignes."""
        c_params = (DEFAULTS if params is None else params).context
        day = service_time(now)[0]
        result = []
        for event in self.events:
            first, last = event_times(event, False, params=c_params)[0], event_times(event, True, params=c_params)[2]
            finished = last < now
            try:
                today = service_time(event.start)[0] == day
            except (ValueError, OverflowError, OSError):
                continue  # date absurde : cet événement seul est ignoré, pas tout le direct
            if finished or not today:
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
