"""Trajectoire estimée des trams entre deux positions reçues.

Une position a déjà une trentaine de secondes à sa réception. On la projette sur la voie, puis
on prolonge le mouvement jusqu'à maintenant grâce à la vitesse et aux heures de passage prévues.
"""

import math
from dataclasses import dataclass

EARTH_M = 6_371_000
MAX_STOP_OFFSET_M = 80  # quai trop loin de la voie : le tracé ne correspond pas à la course
MAX_VEHICLE_OFFSET_M = 60  # véhicule hors de la voie : dépôt, déviation
AT_STOP_M = 30

MAX_SPEED = 19.0  # m/s, environ 70 km/h
CRUISE_SPEED = 8.0  # vitesse supposée quand la prévision est inutilisable
MIN_DWELL_S = 15
RAMP_S = 8  # durée d'une accélération ou d'un freinage
MAX_EXTRAPOLATION_S = 90  # sans nouvelle position, le véhicule se fige

STEP_S = 5
HORIZON_S = 90


class Track:
    """Une voie ; les positions y sont repérées par la distance depuis son début."""

    def __init__(self, points: list, closed: bool = False):
        # Sur une boucle, la voie est doublée pour qu'une course puisse passer le raccord.
        self.points = points + points if closed else points
        self.length = 0.0
        self.starts = [0.0]
        for (lon1, lat1), (lon2, lat2) in zip(self.points, self.points[1:]):
            dx, dy = _meters(lon1, lat1, lon2, lat2)
            self.starts.append(self.starts[-1] + math.hypot(dx, dy))
        self.length = self.starts[-1]

    def project(self, lat: float, lon: float, max_offset: float) -> list:
        """Passages de la voie près du point : [(distance sur la voie, écart)]."""
        found = []
        previous_near = False
        for i in range(len(self.points) - 1):
            ax, ay = _meters(lon, lat, *self.points[i])
            bx, by = _meters(lon, lat, *self.points[i + 1])
            dx, dy = bx - ax, by - ay
            square = dx * dx + dy * dy
            t = min(1.0, max(0.0, -(ax * dx + ay * dy) / square)) if square else 0.0
            offset = math.hypot(ax + t * dx, ay + t * dy)
            near = offset <= max_offset
            if near:
                candidate = (self.starts[i] + t * math.sqrt(square), offset)
                if not previous_near:
                    found.append(candidate)
                elif offset < found[-1][1]:
                    found[-1] = candidate
            previous_near = near
        return found


def _meters(lon1, lat1, lon2, lat2):
    scale = math.cos(math.radians((lat1 + lat2) / 2))
    return (
        EARTH_M * math.radians(lon2 - lon1) * scale,
        EARTH_M * math.radians(lat2 - lat1),
    )


def is_closed(points: list) -> bool:
    return math.hypot(*_meters(*points[0], *points[-1])) < 100


@dataclass
class Route:
    """Parcours d'une course : la voie suivie et la distance de chaque arrêt."""

    path_index: int
    backwards: bool  # la voie est parcourue de son dernier point vers le premier
    track: Track
    stops: list  # [(stop_id, distance)]


def orient(paths: list) -> list:
    """Voies d'une ligne dans les deux sens : [(indice, à rebours, voie)].

    Les tracés aller et retour publiés sont souvent numérisés dans le même sens.
    """
    return [
        (index, backwards, Track(points[::-1] if backwards else points, is_closed(points)))
        for index, points in enumerate(paths)
        for backwards in (False, True)
    ]


def match_route(pattern: tuple, tracks: list, project) -> Route | None:
    """Voie la plus proche de tous les arrêts, parcourus dans l'ordre.

    `tracks` vient de `orient` ; `project(voie, stop_id)` donne ses passages près d'un arrêt.
    """
    best = None
    for index, backwards, track in tracks:
        options = [(0.0, [])]  # [(écart cumulé, distances)], une par passage du dernier arrêt
        for stop_id in pattern:
            extended = []
            for distance, offset in project(track, stop_id):
                before = [o for o in options if not o[1] or o[1][-1] < distance]
                if before:
                    cost, chosen = min(before)
                    extended.append((cost + offset, [*chosen, distance]))
            options = extended
            if not options:
                break
        if options and (best is None or min(options)[0] < best[0]):
            cost, distances = min(options)
            best = (cost, Route(index, backwards, track, list(zip(pattern, distances))))
    return best[1] if best else None


def upcoming_stops(route: Route, predictions: list) -> list:
    """Associe les prévisions aux arrêts : [(distance, arrivée, départ)].

    `predictions` : [(stop_id, arrivée ou None, départ ou None)], dans l'ordre du parcours.
    """
    result = []
    end = len(route.stops)
    # À rebours : sur une boucle, le quai de départ est aussi celui d'arrivée.
    for stop_id, arrival, departure in reversed(predictions):
        for i in range(end - 1, -1, -1):
            if route.stops[i][0] == stop_id:
                result.append((route.stops[i][1], arrival, departure))
                end = i
                break
    return result[::-1]


def locate(route: Route, lat: float, lon: float, stops: list, time: float) -> float | None:
    """Distance du véhicule sur la voie, ou None s'il n'est pas dessus."""
    candidates = route.track.project(lat, lon, MAX_VEHICLE_OFFSET_M)
    if not candidates:
        return None
    if len(candidates) == 1:
        return candidates[0][0]
    # La voie passe plusieurs fois ici : on retient le passage juste avant le prochain arrêt.
    following = next(
        (d for d, arrival, departure in stops if (departure or arrival or 0) >= time), None
    )
    if following is not None:
        before = [c for c in candidates if c[0] <= following + AT_STOP_M]
        if before:
            return max(before)[0]
    return min(candidates, key=lambda c: c[1])[0]


def plan(distance: float, speed: float, time: float, stops: list) -> list:
    """Étapes prévues : [(début, fin, distance début, distance fin, part à l'arrêt, freine)]."""
    legs = []
    limit = time + MAX_EXTRAPOLATION_S
    rolling = speed > 1
    for stop, arrival, departure in stops:
        if stop < distance - AT_STOP_M:
            continue
        if time >= limit:
            break
        if stop - distance > (0 if legs else AT_STOP_M) or (rolling and stop > distance):
            gap = stop - distance
            fastest = gap / MAX_SPEED
            # Un tram lancé n'attendra pas une prévision tardive au milieu de la voie.
            slowest = gap / max(speed / 2, 1.5) if rolling else math.inf
            duration = arrival - time if arrival and arrival > time else gap / CRUISE_SPEED
            duration = max(min(duration, slowest), fastest, 1)
            legs.append((time, time + duration, distance, stop, not rolling, True))
            time += duration
            dwell_until = max(departure or 0, time + MIN_DWELL_S)
        else:
            # Déjà à quai : il repart à l'heure prévue.
            dwell_until = max(departure or 0, time + (0 if departure else MIN_DWELL_S))
            stop = max(stop, distance)
            legs.append((time, time, distance, distance, True, True))
        time = dwell_until
        distance = stop
        rolling = False
        speed = 0
    return legs


def _progress(elapsed: float, duration: float, starts_still: bool, ends_still: bool) -> float:
    """Part de l'étape parcourue, avec accélération et freinage progressifs."""
    ramp = min(RAMP_S, duration / 2)
    up = ramp if starts_still else 0
    down = ramp if ends_still else 0
    top = 1 / (duration - up / 2 - down / 2)
    if elapsed < up:
        return top * elapsed**2 / (2 * up)
    if elapsed <= duration - down:
        return top * (elapsed - up / 2)
    left = duration - elapsed
    return 1 - top * left**2 / (2 * down)


def distance_at(legs: list, initial: float, time: float) -> float:
    current = initial
    for start, end, origin, target, starts_still, ends_still in legs:
        if time < start:
            break
        if time >= end:
            current = target
            continue
        return origin + (target - origin) * _progress(
            time - start, end - start, starts_still, ends_still
        )
    return current


def estimate(route: Route, vehicle, predictions: list, now: float) -> dict | None:
    """Distances prévues sur la voie toutes les STEP_S secondes, à partir de maintenant.

    `vehicle` : (lat, lon, vitesse en m/s, heure de la position).
    """
    lat, lon, speed, time = vehicle
    stops = upcoming_stops(route, predictions)
    distance = locate(route, lat, lon, stops, time)
    if distance is None:
        return None
    legs = plan(distance, speed, time, stops)
    frozen = time + MAX_EXTRAPOLATION_S
    start = int(now) - STEP_S
    samples = [
        round(distance_at(legs, distance, min(t, frozen)))
        for t in range(start, start + STEP_S + HORIZON_S + 1, STEP_S)
    ]
    return {
        "path": route.path_index,
        "backwards": route.backwards,
        "start": start,
        "step": STEP_S,
        "distances": samples,
    }
