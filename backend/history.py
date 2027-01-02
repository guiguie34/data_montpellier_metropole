"""Logique pure d'historique : courses prévues, passages effectifs et positions."""

import csv
import io
import math
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone

from .download import open_zip
from .realtime import CANCELED, MAX_TIME_GAP_S, SKIPPED, line_and_headsign
from .ridership import PARIS, service_time

# Un passage encore dans le flux est figé une fois dépassé de ce délai.
SETTLE_PAST_S = 120
# Un arrêt disparu du flux est retenu s'il était à moins de ce délai dans le futur.
DISAPPEAR_FUTURE_S = 60
# Au-delà, un passage suivi est oublié pour borner la mémoire.
RETENTION_S = 12 * 3600
# Un passage rendu est retenu tant que le flux le garde, puis pendant ce délai.
EMITTED_S = 3600
# Fenêtre de validité d'un horodatage de position véhicule.
MAX_FUTURE_S = 5 * 60
MAX_PAST_S = 3600
# Marge ajoutée à `planned - start_s` : absorbe le saut d'heure d'été (1 h) et un petit décalage.
DST_MARGIN_S = 2 * 3600


def _utc(timestamp: float) -> datetime:
    return datetime.fromtimestamp(timestamp, timezone.utc)


def _seconds(clock: str) -> int:
    hours, minutes, seconds = clock.split(":")
    return int(hours) * 3600 + int(minutes) * 60 + int(seconds)


def trip_starts(gtfs_zip: bytes) -> dict[str, int]:
    """{trip_id: heure de départ en secondes depuis minuit} ; lecture en flux."""
    starts: dict[str, int] = {}
    with open_zip(gtfs_zip) as archive:
        with archive.open("stop_times.txt") as f:
            reader = csv.reader(io.TextIOWrapper(f, "utf-8-sig"))
            header = next(reader, None)
            if not header:
                return starts
            i_trip = header.index("trip_id")
            i_dep = header.index("departure_time")
            i_arr = header.index("arrival_time")
            for row in reader:
                clock = row[i_dep] or row[i_arr]
                if not clock:
                    continue
                t = _seconds(clock)
                trip_id = row[i_trip]
                prev = starts.get(trip_id)
                if prev is None or t < prev:
                    starts[trip_id] = t
    return starts


def planned_trips(gtfs_zip: bytes, network, day: date) -> list:
    """Courses prévues ce jour pour les lignes connues du réseau."""
    wanted = day.strftime("%Y%m%d")
    with open_zip(gtfs_zip) as archive:

        def rows(name):
            with archive.open(f"{name}.txt") as f:
                yield from csv.DictReader(io.TextIOWrapper(f, "utf-8-sig"))

        services = {
            r["service_id"]
            for r in rows("calendar_dates")
            if r["date"] == wanted and r["exception_type"] == "1"
        }
        return [
            (day, r["trip_id"], r["route_id"], r.get("trip_headsign") or None, None, None, False)
            for r in rows("trips")
            if r["service_id"] in services and r["route_id"] in network.lines
        ]


def planned_times(gtfs_zip: bytes, trip_ids: set[str]) -> dict[tuple[str, str], int]:
    """{(course, arrêt): départ prévu en secondes}, sauf aux arrêts où une course passe deux fois."""
    times: dict[tuple[str, str], int] = {}
    twice = set()
    with open_zip(gtfs_zip) as archive, archive.open("stop_times.txt") as f:
        for r in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
            clock = r["trip_id"] in trip_ids and (r["departure_time"] or r["arrival_time"])
            if not clock:
                continue
            key = r["trip_id"], r["stop_id"]
            if key in times:
                twice.add(key)
            times[key] = _seconds(clock)
    return {key: seconds for key, seconds in times.items() if key not in twice}


def fill_planned(day: date, missing: list[tuple], times: dict[tuple[str, str], int]) -> list[tuple]:
    """Heures prévues à ajouter : (jour, course, arrêt, heure), d'après des (course, arrêt, heure estimée).

    Une course dont chaque passage tombe à la seconde de l'horaire n'est pas suivie : la TaM recopie ses horaires,
    et la compléter ferait croire à un bus toujours à l'heure.
    """
    rows = defaultdict(list)
    followed = set()
    for trip_id, stop_id, estimated in missing:
        if (trip_id, stop_id) not in times:
            continue
        planned = planned_moment(day, times[trip_id, stop_id])
        rows[trip_id].append((day, trip_id, stop_id, planned))
        if estimated != planned:
            followed.add(trip_id)
    return [row for trip_id in rows if trip_id in followed for row in rows[trip_id]]


def planned_moment(day: date, seconds: int) -> datetime:
    """Heure prévue d'un jour de service : le GTFS compte depuis midi moins douze heures."""
    noon = datetime.combine(day, time(12), PARIS).astimezone(timezone.utc)
    return noon + timedelta(seconds=seconds - 12 * 3600)


def service_day(planned: float, start_s: int | None) -> date:
    """Jour de service d'une course (Europe/Paris), y compris après minuit et aux changements d'heure."""
    if start_s is None:
        return service_time(planned)[0]
    return datetime.fromtimestamp(planned - start_s + DST_MARGIN_S, PARIS).date()


def likely_day(now: float, start_s: int | None) -> date:
    """Jour de service, faute d'heure prévue : départ entre 6 h avant et 18 h après `now`."""
    if start_s is None:
        return service_time(now)[0]
    return datetime.fromtimestamp(now - start_s + 18 * 3600, PARIS).date()


def _stop_times(update, is_last: bool) -> tuple[int | None, int | None]:
    """(estimé, prévu) d'un arrêt ; départ de préférence, sauf au dernier arrêt de la course."""
    order = ("arrival", "departure") if is_last else ("departure", "arrival")
    for name in order:
        if update.HasField(name):
            event = getattr(update, name)
            if event.time:
                planned = event.time - event.delay if event.HasField("delay") else None
                return event.time, planned
    return None, None


class PassageTracker:
    """Suit les prévisions de passage et rend chaque passage une seule fois."""

    def __init__(self, starts: dict):
        self.starts = starts
        self._pending: dict[tuple[str, str], dict] = {}
        self._emitted: dict[tuple[str, str], float] = {}

    def _row(self, trip_id: str, stop_id: str, entry: dict, now: float) -> tuple:
        planned = entry["planned"]
        skipped = entry["skipped"]
        estimated = None if skipped else entry["estimated"]
        known = planned if planned is not None else estimated
        start = self.starts.get(trip_id)
        day = likely_day(now, start) if known is None else service_day(known, start)
        return (
            day,
            trip_id,
            stop_id,
            _utc(planned) if planned is not None else None,
            _utc(estimated) if estimated is not None else None,
            skipped,
        )

    def _finish(self, key: tuple[str, str], now: float) -> list:
        """Retire un passage du suivi et rend sa ligne ; un passage impossible à dater est perdu."""
        entry = self._pending.pop(key)
        self._emitted[key] = now
        try:
            return [self._row(*key, entry, now)]
        except (ValueError, OverflowError, OSError):
            return []

    def update(self, trip_updates: dict, now: float) -> list:
        """Met à jour l'état avec les prévisions du moment et rend les passages finalisés."""
        result = []
        active: set[tuple[str, str]] = set()
        canceled: set[str] = set()

        for trip_id, tu in trip_updates.items():
            if tu.trip.schedule_relationship == CANCELED:
                canceled.add(trip_id)
                continue
            stops = tu.stop_time_update
            last_idx = len(stops) - 1
            for idx, stop in enumerate(stops):
                stop_id = stop.stop_id
                if not stop_id:
                    continue
                key = (trip_id, stop_id)
                if key in self._emitted:
                    self._emitted[key] = now
                    continue
                active.add(key)
                skipped = stop.schedule_relationship == SKIPPED
                estimated, planned = _stop_times(stop, idx == last_idx)
                prev = self._pending.get(key)
                if skipped:
                    # Conserve l'heure prévue connue avant que l'arrêt soit marqué SKIPPED.
                    if planned is None and prev is not None:
                        planned = prev["planned"]
                    self._pending[key] = {
                        "estimated": None,
                        "planned": planned,
                        "skipped": True,
                        "seen_at": now,
                    }
                elif estimated is not None:
                    self._pending[key] = {
                        "estimated": estimated,
                        "planned": planned,
                        "skipped": False,
                        "seen_at": now,
                    }
                elif prev is not None:
                    prev["seen_at"] = now

        for key, entry in list(self._pending.items()):
            trip_id, stop_id = key
            if trip_id in canceled:
                # Course annulée : seuls les arrêts déjà passés avant l'annulation comptent.
                if entry["skipped"]:
                    ready = entry["planned"] is None or entry["planned"] <= now
                else:
                    ready = entry["estimated"] is not None and entry["estimated"] <= now
                if ready:
                    result += self._finish(key, now)
                else:
                    del self._pending[key]
                continue

            if key in active:
                if entry["skipped"]:
                    ready = entry["planned"] is None or now >= entry["planned"]
                else:
                    ready = entry["estimated"] is not None and now - entry["estimated"] >= SETTLE_PAST_S
                if ready:
                    result += self._finish(key, now)
                continue

            # L'arrêt ou la course a quitté le flux.
            if entry["skipped"]:
                ready = entry["planned"] is None or entry["planned"] <= now + DISAPPEAR_FUTURE_S
            else:
                ready = entry["estimated"] is not None and entry["estimated"] <= now + DISAPPEAR_FUTURE_S
            if ready:
                result += self._finish(key, now)
            else:
                del self._pending[key]

        cutoff = now - RETENTION_S
        self._pending = {k: v for k, v in self._pending.items() if v["seen_at"] >= cutoff}
        self._emitted = {k: ts for k, ts in self._emitted.items() if ts >= now - EMITTED_S}
        return result

    def dump(self) -> dict:
        """État sérialisable en JSON, pour reprendre sans doublon ni perte."""
        return {
            "pending": [
                [trip_id, stop_id, e["estimated"], e["planned"], e["skipped"], e["seen_at"]]
                for (trip_id, stop_id), e in self._pending.items()
            ],
            "emitted": [
                [trip_id, stop_id, ts] for (trip_id, stop_id), ts in self._emitted.items()
            ],
        }

    def restore(self, state: dict) -> None:
        """Restaure un état produit par `dump`."""
        if not isinstance(state, dict):
            return
        pending: dict[tuple[str, str], dict] = {}
        for row in state.get("pending", ()):
            if isinstance(row, (list, tuple)) and len(row) == 6:
                trip_id, stop_id, estimated, planned, skipped, seen_at = row
                try:
                    entry = {
                        "estimated": int(estimated) if estimated is not None else None,
                        "planned": int(planned) if planned is not None else None,
                        "skipped": bool(skipped),
                        "seen_at": float(seen_at),
                    }
                except (TypeError, ValueError, OverflowError):
                    continue
                times = (t for t in (entry["estimated"], entry["planned"]) if t is not None)
                if all(abs(t - entry["seen_at"]) <= 2 * MAX_TIME_GAP_S for t in times):
                    pending[str(trip_id), str(stop_id)] = entry
        emitted: dict[tuple[str, str], float] = {}
        for row in state.get("emitted", ()):
            if isinstance(row, (list, tuple)) and len(row) == 3:
                trip_id, stop_id, ts = row
                try:
                    emitted[str(trip_id), str(stop_id)] = float(ts)
                except (TypeError, ValueError):
                    continue
        self._pending = pending
        self._emitted = emitted


def _trip_reference_time(trip_update) -> float | None:
    """Heure prévue (ou estimée) d'un arrêt de la course."""
    stops = trip_update.stop_time_update
    last_idx = len(stops) - 1
    first_estimated = None
    for idx, stop in enumerate(stops):
        estimated, planned = _stop_times(stop, idx == last_idx)
        if planned is not None:
            return float(planned)
        if first_estimated is None and estimated is not None:
            first_estimated = float(estimated)
    return first_estimated


def seen_trips(trip_updates: dict, feed, network, starts: dict, now: float) -> list:
    """Courses observées dans les flux temps réel, pour les lignes connues du réseau."""
    vehicles_by_trip: dict[str, tuple[int, str | None, str, str | None]] = {}
    if feed is not None:
        for entity in feed.entity:
            if not entity.HasField("vehicle"):
                continue
            v = entity.vehicle
            trip_id = v.trip.trip_id
            if not trip_id:
                continue
            if v.timestamp and (v.timestamp > now + MAX_FUTURE_S or now - v.timestamp > MAX_PAST_S):
                continue
            line_id, headsign = line_and_headsign(v.trip, network)
            if line_id not in network.lines:
                continue
            prev = vehicles_by_trip.get(trip_id)
            if prev is None or v.timestamp >= prev[0]:
                vehicle_id = v.vehicle.id or entity.id or None
                vehicles_by_trip[trip_id] = (v.timestamp, vehicle_id, line_id, headsign or None)

    seen_at = _utc(now)
    result = []
    handled: set[str] = set()

    for trip_id, tu in trip_updates.items():
        if not trip_id:
            continue
        line_id, headsign = line_and_headsign(tu.trip, network)
        if line_id not in network.lines:
            continue
        handled.add(trip_id)
        canceled = tu.trip.schedule_relationship == CANCELED
        running = trip_id in vehicles_by_trip
        vehicle_id = vehicles_by_trip[trip_id][1] if running else (
            (tu.vehicle.id or None) if tu.HasField("vehicle") else None
        )
        first_seen = None if (canceled and not running) else seen_at
        ref, start = _trip_reference_time(tu), starts.get(trip_id)
        day = likely_day(now, start) if ref is None else service_day(ref, start)
        result.append((day, trip_id, line_id, headsign or None, vehicle_id, first_seen, canceled))

    for trip_id, (_, vehicle_id, line_id, headsign) in vehicles_by_trip.items():
        if trip_id in handled:
            continue
        day = likely_day(now, starts.get(trip_id))
        result.append((day, trip_id, line_id, headsign, vehicle_id, seen_at, False))

    return result


def positions(feed, network, now: float) -> list:
    """Positions valides des véhicules du flux, y compris pour les courses inconnues."""
    result = []
    for entity in feed.entity:
        if not entity.HasField("vehicle"):
            continue
        v = entity.vehicle
        if not v.HasField("position") or not v.timestamp:
            continue
        if v.timestamp > now + MAX_FUTURE_S or now - v.timestamp > MAX_PAST_S:
            continue
        lat, lon = v.position.latitude, v.position.longitude
        if not (math.isfinite(lat) and math.isfinite(lon)):
            continue
        trip_id = v.trip.trip_id or None
        known = network.trips.get(trip_id) if trip_id else None
        line_id = known.line_id if known else (v.trip.route_id or None)
        bearing = None
        if v.position.HasField("bearing") and math.isfinite(v.position.bearing):
            bearing = round(v.position.bearing) % 360
        speed = None
        if v.position.HasField("speed") and math.isfinite(v.position.speed):
            speed = round(v.position.speed, 2)
        result.append(
            (
                _utc(v.timestamp),
                v.vehicle.id or entity.id,
                trip_id,
                line_id,
                round(lat, 6),
                round(lon, 6),
                bearing,
                speed,
            )
        )
    return result
