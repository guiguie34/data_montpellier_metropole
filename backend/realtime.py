"""Décodage des flux GTFS-RT de la TaM en structures JSON simples."""

import logging
import math
import re
from collections import defaultdict
from statistics import median

from google.transit import gtfs_realtime_pb2 as pb

from .accuracy import Accuracy
from .fleet import model_of
from .gtfs import Network
from .habits import BUS, TRAM, Habits, track_key
from .junctions import give_way
from .motion import AT_STOP_M, DEFAULT_DWELL_S, Move, foresee, take_turns

log = logging.getLogger(__name__)

# Au-delà, la position est trop ancienne pour être affichée.
MAX_POSITION_AGE_S = 600
# Une heure de passage plus éloignée que cela du moment présent est une erreur du flux.
MAX_TIME_GAP_S = 48 * 3600
MAX_DELAY_S = 24 * 3600
MAX_DWELL_S = 180  # au-delà, c'est une régulation ou un incident, pas un arrêt habituel
APPROACH_S = 7  # la TaM compte aussi l'entrée et la sortie du quai : 31 s pour 24 s d'immobilité
MIN_DWELLS = 3  # arrêts observés à un quai pour s'y fier
MIN_ALL_DWELLS = 20  # et sur tout le réseau
HOLD_S = 90  # arrêté depuis plus longtemps, un tram attend une correspondance ou un incident
START_GRACE_S = 120  # le temps que la TaM publie le détail d'une course qui vient de partir
MOVING_SPEED = 2  # m/s ; à partir de là, il repart

CANCELED = pb.TripDescriptor.CANCELED
SKIPPED = pb.TripUpdate.StopTimeUpdate.SKIPPED


def parse_feed(content: bytes) -> pb.FeedMessage:
    message = pb.FeedMessage()
    message.ParseFromString(content)
    return message


def drop_absurd_times(feed, now: float) -> None:
    """Efface du flux les heures et retards impossibles, qui feraient échouer les calculs."""
    for entity in feed.entity:
        if not entity.HasField("trip_update"):
            continue
        for update in entity.trip_update.stop_time_update:
            for name in ("arrival", "departure"):
                if not update.HasField(name):
                    continue
                event = getattr(update, name)
                if event.time and abs(event.time - now) > MAX_TIME_GAP_S:
                    update.ClearField(name)
                elif abs(event.delay) > MAX_DELAY_S:
                    event.ClearField("delay")


def event_time(update) -> int | None:
    """Heure de passage prévue : départ de préférence, sinon arrivée."""
    for name in ("departure", "arrival"):
        if update.HasField(name) and getattr(update, name).time:
            return getattr(update, name).time
    return None


def event_delay(update) -> int | None:
    for name in ("departure", "arrival"):
        if update.HasField(name) and getattr(update, name).HasField("delay"):
            return getattr(update, name).delay
    return None


def index_trip_updates(feed) -> dict:
    return {
        e.trip_update.trip.trip_id: e.trip_update
        for e in feed.entity
        if e.HasField("trip_update")
    }


def upcoming(trip_update, now: float):
    for update in trip_update.stop_time_update:
        time = event_time(update)
        if time and time >= now and update.schedule_relationship != SKIPPED:
            yield update, time


def line_and_headsign(trip, network: Network):
    known = network.trips.get(trip.trip_id)
    return (known.line_id, known.headsign) if known else (trip.route_id, None)


def vehicles(
    feed,
    trip_updates: dict,
    network: Network,
    now: float,
    *,
    model_of=model_of,
    habits: Habits | None = None,
    accuracy: Accuracy | None = None,
) -> list:
    dwell_of = usual_dwells(trip_updates, network, now)
    result, moves = [], []
    for entity in feed.entity:
        if not entity.HasField("vehicle"):
            continue
        v = entity.vehicle
        line_id, headsign = line_and_headsign(v.trip, network)
        if line_id not in network.lines or not v.HasField("position"):
            continue
        if v.timestamp and now - v.timestamp > MAX_POSITION_AGE_S:
            continue
        if not (math.isfinite(v.position.latitude) and math.isfinite(v.position.longitude)):
            continue
        trip_update = trip_updates.get(v.trip.trip_id)
        following = next(upcoming(trip_update, now), None) if trip_update else None
        moves.append(movement(v, trip_update, network, dwell_of, habits))
        result.append(
            {
                "id": v.vehicle.id or entity.id,
                "model": model_of(v.vehicle.id),
                "line": line_id,
                "trip": v.trip.trip_id,
                "headsign": headsign,
                "lat": round(v.position.latitude, 6),
                "lon": round(v.position.longitude, 6),
                "bearing": round(v.position.bearing) if math.isfinite(v.position.bearing) and v.position.HasField("bearing") else None,
                "delay": event_delay(following[0]) if following else None,
                "time": v.timestamp or feed.header.timestamp,
            }
        )
    if habits:
        habits.forget_others({vehicle["trip"] for vehicle in result})
    # Toujours dans le même ordre : à égalité, le même tram passe d'un relevé à l'autre.
    ordered = sorted(zip(result, moves), key=lambda pair: (pair[0]["trip"], pair[0]["id"]))
    known = [move for _, move in ordered if move]
    give_way(known, now)
    take_turns(known, now)
    if accuracy is not None:
        failed = False
        for vehicle, move in ordered:
            if move:
                try:
                    accuracy.follow(vehicle["trip"], move, now)
                except Exception:
                    if not failed:
                        failed = True
                        log.exception("Précision impossible à suivre pour la course %s", vehicle["trip"])
    for vehicle, move in zip(result, moves):
        vehicle["motion"] = move and move.sample(now)
    return result


def usual_dwells(trip_updates: dict, network: Network, now: float):
    """Durée habituelle de l'arrêt à chaque quai, d'après les trams en service qui y sont passés.

    La TaM donne l'arrivée et le départ réels des arrêts déjà faits. Les terminus ne comptent pas.
    """
    seen = defaultdict(list)
    for trip_id, trip_update in trip_updates.items():
        trip = network.trips.get(trip_id)
        if trip is None or trip.route is None:
            continue
        for update in trip_update.stop_time_update[1:-1]:
            arrival, departure = update.arrival.time, update.departure.time
            if arrival and arrival < departure <= now and departure - arrival <= MAX_DWELL_S:
                seen[update.stop_id].append(max(departure - arrival - APPROACH_S, 0))
    everywhere = [duration for durations in seen.values() for duration in durations]
    default = median(everywhere) if len(everywhere) >= MIN_ALL_DWELLS else DEFAULT_DWELL_S
    usual = {stop: median(found) for stop, found in seen.items() if len(found) >= MIN_DWELLS}
    return lambda stop_id: usual.get(stop_id, default)


def movement(v, trip_update, network: Network, dwell_of=None, habits=None) -> Move | None:
    """Mouvement prévu, pour les courses dont on connaît la voie et les prévisions."""
    trip = network.trips.get(v.trip.trip_id)
    route = trip and (trip.route or trip.road)
    if route is None or trip_update is None or not v.timestamp:
        return None
    predictions = [
        (
            update.stop_id,
            update.arrival.time or None,
            update.departure.time or None,
        )
        for update in trip_update.stop_time_update
        if update.schedule_relationship != SKIPPED
    ]
    position = (v.position.latitude, v.position.longitude, v.position.speed, v.timestamp)
    move = foresee(route, position, predictions, dwell_of)
    if move and habits:
        try:
            still = habits.still(v.trip.trip_id, move.distance, v.timestamp)
            key = track_key(trip.line_id, route)
            place = route.track.place(move.distance)
            likeness = TRAM if trip.route else BUS
            move.advances = habits.advances(key, place, v.position.speed, still, likeness)
            # Au terminus de départ, l'heure prévue renseigne mieux que la durée de l'arrêt.
            has_left = move.distance > route.stops[0][1] + AT_STOP_M
            move.is_held = has_left and still >= HOLD_S and v.position.speed < MOVING_SPEED
        except Exception:
            # Ce tram suit les prévisions ; les autres véhicules ne doivent pas en pâtir.
            if not habits.has_failed:
                habits.has_failed = True
                log.exception("Allure apprise inutilisable pour la course %s", v.trip.trip_id)
    return move


def next_stops(trip_update, network: Network, now: float) -> list:
    return [
        {
            "name": network.stop_names.get(update.stop_id, update.stop_id),
            "time": time,
            "delay": event_delay(update),
        }
        for update, time in upcoming(trip_update, now)
    ]


# Itinéraires que la TaM signale en abrégé au bout de la destination.
VARIANTS = (
    (re.compile(r"\bAig$"), "via Aiguelongue"),
    (re.compile(r"\bZi$", re.IGNORECASE), "par la zone industrielle"),
    (re.compile(r"\bDirect$"), "direct"),
)


def variant(headsign: str | None) -> str | None:
    """Itinéraire particulier d'une course : « Ch Gaulle Via Aig » passe par Aiguelongue."""
    for pattern, text in VARIANTS:
        if pattern.search(headsign or ""):
            return text
    return None


def planned_passage(trip_update, trip, stop_ids: set, now: float):
    """(quai, heure, retard) à cet arrêt d'un véhicule dont la TaM n'annonce que le départ du terminus.

    Sur certaines lignes, le détail des arrêts n'est publié qu'au départ. Le temps de trajet prévu
    est alors ajouté à l'heure de départ annoncée, qui tient déjà compte d'un éventuel retard.
    """
    if trip is None or not trip.calls or len(trip_update.stop_time_update) != 1:
        return None
    start = trip_update.stop_time_update[0]
    left = event_time(start)
    if start.stop_id != trip.calls[0][0] or start.schedule_relationship == SKIPPED or not left:
        return None
    # Resté sans détail après l'heure du départ, il n'est sans doute pas parti.
    if left < now - START_GRACE_S:
        return None
    for stop_id, offset in trip.calls[1:-1]:
        if stop_id in stop_ids and left + offset >= now:
            return stop_id, left + offset, event_delay(start)
    return None


def departures(station, trip_updates: dict, network: Network, now: float, limit=20) -> list:
    stop_ids = set(station.stop_ids)
    result = []
    for trip_id, trip_update in trip_updates.items():
        if trip_update.trip.schedule_relationship == CANCELED:
            continue
        line_id, headsign = line_and_headsign(trip_update.trip, network)
        if line_id not in network.lines:
            continue
        known = network.trips.get(trip_id)
        # Au terminus, on ne peut pas monter (le flux y annonce parfois un départ).
        announced = next(
            (
                (update.stop_id, time, event_delay(update))
                for update, time in upcoming(trip_update, now)
                if update.stop_id in stop_ids and not (known and update.stop_id == known.terminus)
            ),
            None,
        )
        passage = announced or planned_passage(trip_update, known, stop_ids, now)
        if passage is None:
            continue
        stop_id, time, delay = passage
        result.append(
            {
                "line": line_id,
                "trip": trip_id,
                "headsign": headsign,
                # La TaM écrit un même terminus de plusieurs façons : regrouper par son arrêt.
                "terminus": network.stop_names.get(known.terminus) if known else None,
                "way": known.way if known else None,
                "via": variant(headsign),
                "stop": stop_id,
                "time": time,
                "delay": delay,
                "planned": announced is None,
            }
        )
    result.sort(key=lambda d: d["time"])
    return result[:limit]


def by_place(station, departures_of, limit: int) -> list:
    """Départs d'un arrêt ; une course qui s'arrête à plusieurs de ses endroits donne les suivants dans `also`.

    `departures_of` : calcule les départs d'un arrêt, ou d'un seul de ses endroits.
    """
    if not station.places:
        return departures_of(station)
    trips = defaultdict(list)
    for place in station.places:
        for departure in departures_of(place):
            trips[departure["trip"]].append(departure)
    result = []
    for calls in trips.values():
        first, *others = sorted(calls, key=lambda d: d["time"])
        also = [{key: d[key] for key in ("stop", "time", "delay")} for d in others]
        result.append({**first, "also": also} if also else first)
    return sorted(result, key=lambda d: d["time"])[:limit]


def alerts(feed, network: Network, now: float) -> list:
    """Perturbations en cours ou à venir."""
    result = []
    for entity in feed.entity:
        if not entity.HasField("alert"):
            continue
        alert = entity.alert
        periods = [(p.start, p.end) for p in alert.active_period]
        if periods and all(end and end < now for _, end in periods):
            continue
        text = translated(alert.description_text) or translated(alert.header_text)
        if not text:
            continue
        lines = {i.route_id for i in alert.informed_entity if i.route_id in network.lines}
        current = [p for p in periods if not (p[1] and p[1] < now)]
        start, end = min(current) if current else (0, 0)
        result.append(
            {
                "id": entity.id,
                "text": text,
                "lines": sorted(lines),
                "start": start or None,
                "end": end or None,
            }
        )
    return result


def translated(text) -> str:
    options = {t.language: t.text.strip() for t in text.translation}
    return options.get("fr") or next(iter(options.values()), "")
