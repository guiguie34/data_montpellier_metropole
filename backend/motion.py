"""Trajectoire estimée des trams entre deux positions reçues.

Une position a déjà une trentaine de secondes à sa réception. On la projette sur la voie, puis
on prolonge le mouvement jusqu'à maintenant grâce à la vitesse et aux heures de passage prévues.
"""

import math
from bisect import bisect_right
from dataclasses import dataclass
from itertools import groupby

EARTH_M = 6_371_000
MAX_STOP_OFFSET_M = 80  # quai trop loin de la voie : le tracé ne correspond pas à la course
MAX_VEHICLE_OFFSET_M = 60  # véhicule hors de la voie : dépôt, déviation
AT_STOP_M = 30
TWIN_M = (1.5, 12)  # écart entre la voie d'un sens et celle de l'autre
SIDE_SAMPLES = 30
MIN_SINGLE_M = 30  # en dessous, les deux voies ne font que se croiser
CLEARANCE_M = 20  # demi-longueur d'une rame
MAX_TURNS = 30  # attentes calculées au plus pour un même relevé

LAP_MARGIN_M = 200  # jeu laissé au raccord d'une boucle

MAX_SPEED = 19.0  # m/s, environ 70 km/h
CRUISE_SPEED = 8.0  # vitesse supposée quand la prévision est inutilisable
DEFAULT_DWELL_S = 24  # arrêt à quai, faute de durées observées
RAMP_S = 8  # durée d'une accélération ou d'un freinage
MAX_EXTRAPOLATION_S = 90  # sans nouvelle position, le véhicule se fige

STEP_S = 5
HORIZON_S = 90


@dataclass(frozen=True)
class Single:
    """Portion de voie unique, parcourue tour à tour dans les deux sens."""

    start: float
    end: float
    entry: tuple  # point d'entrée dans ce sens
    ends: frozenset  # ses deux extrémités, communes aux deux sens


class Track:
    """Une voie ; les positions y sont repérées par la distance depuis son début."""

    wrong_way = False  # l'autre voie est à droite : ce sens-là roule sur l'autre
    singles = ()  # voies uniques, dans l'ordre du parcours
    junctions = ()  # aiguillages : [(distance, autre voie, distance sur l'autre voie)]

    def __init__(self, points: list, closed: bool = False):
        # Sur une boucle, la voie est doublée pour qu'une course puisse passer le raccord.
        self.points = points + points if closed else points
        self.length = 0.0
        self.starts = [0.0]
        for (lon1, lat1), (lon2, lat2) in zip(self.points, self.points[1:]):
            dx, dy = _meters(lon1, lat1, lon2, lat2)
            self.starts.append(self.starts[-1] + math.hypot(dx, dy))
        self.length = self.starts[-1]
        self.lap = self.starts[len(points)] if closed else None  # un tour, sur une boucle

    def place(self, distance: float) -> float:
        """Distance depuis le début de la voie, quel que soit le tour sur une boucle."""
        return distance % self.lap if self.lap else distance

    def point(self, distance: float) -> tuple:
        """Longitude et latitude à une distance donnée."""
        i = min(max(bisect_right(self.starts, distance) - 1, 0), len(self.points) - 2)
        length = self.starts[i + 1] - self.starts[i]
        share = min(1.0, max(0.0, (distance - self.starts[i]) / length)) if length else 0.0
        return tuple(a + (b - a) * share for a, b in zip(self.points[i], self.points[i + 1]))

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
    detour: object = None  # `detours.Detour` si la voie est raccourcie


def twin_side(track: Track, others: list) -> int:
    """Côté de la voie de l'autre sens : positif à gauche, négatif à droite, 0 si voie unique."""
    side = 0
    step = max(1, (len(track.points) - 1) // SIDE_SAMPLES)
    for (lon1, lat1), (lon2, lat2) in list(zip(track.points, track.points[1:]))[::step]:
        lon, lat = (lon1 + lon2) / 2, (lat1 + lat2) / 2
        ahead = _meters(lon1, lat1, lon2, lat2)
        for other in others:
            passes = other.project(lat, lon, TWIN_M[1])
            if passes:
                distance, offset = min(passes, key=lambda p: p[1])
                if offset >= TWIN_M[0]:
                    x, y = _meters(lon, lat, *other.point(distance))
                    side += 1 if ahead[0] * y > ahead[1] * x else -1
    return side


def single_sections(track: Track, others: list) -> list:
    """Portions où un autre tracé passe exactement par les mêmes points, dans l'ordre inverse."""
    found = {}
    for other in others:
        shared = {tuple(point): i for i, point in enumerate(other.points)}
        runs = groupby(range(len(track.points)), key=lambda i: tuple(track.points[i]) in shared)
        for is_shared, run in runs:
            run = list(run)
            start, end = track.starts[run[0]], track.starts[run[-1]]
            entry, leaving = (tuple(track.points[i]) for i in (run[0], run[-1]))
            # Dans le même ordre, c'est une autre branche de la ligne qui roule dans ce sens.
            if is_shared and end - start > MIN_SINGLE_M and shared[entry] > shared[leaving]:
                found[start, end] = Single(start, end, entry, frozenset((entry, leaving)))
    return [found[key] for key in sorted(found)]


def orient(paths: list, *, single_track: bool = True) -> list:
    """Voies d'une ligne dans les deux sens : [(indice, à rebours, voie)].

    Les tracés aller et retour publiés sont souvent numérisés dans le même sens, et leurs noms
    ne sont pas fiables. On roule à droite : la voie de l'autre sens doit être à gauche.
    `single_track=False` désactive les voies uniques (des bus se croisent sur la route).
    """
    tracks = [Track(points) for points in paths]
    result, running = [], []
    for index, points in enumerate(paths):
        side = twin_side(tracks[index], tracks[:index] + tracks[index + 1 :])
        for backwards in (False, True):
            track = Track(points[::-1] if backwards else points, is_closed(points))
            track.wrong_way = side > 0 if backwards else side < 0
            result.append((index, backwards, track))
            if side and not track.wrong_way:
                running.append(track)
    if single_track:
        for track in running:
            track.singles = single_sections(track, [t for t in running if t is not track])
    return result


def match_route(pattern: tuple, tracks: list, project) -> Route | None:
    """Voie la plus proche de tous les arrêts, parcourus dans l'ordre, et si possible la bonne pour ce sens.

    `tracks` vient de `orient` ; `project(voie, stop_id)` donne ses passages près d'un arrêt.
    """
    best = None
    for index, backwards, track in tracks:
        # Une course ne fait jamais plus d'un tour. Sans cette limite, un arrêt desservi à l'aller et au
        # retour, rattaché au mauvais passage, ajouterait un tour entier.
        longest = track.lap + LAP_MARGIN_M if track.lap else math.inf
        options = [(0.0, [])]  # [(écart cumulé, distances)], une par passage du dernier arrêt
        for stop_id in pattern:
            extended = []
            for distance, offset in project(track, stop_id):
                before = [
                    o for o in options if not o[1] or (o[1][-1] < distance <= o[1][0] + longest)
                ]
                if before:
                    cost, chosen = min(before)
                    extended.append((cost + offset, [*chosen, distance]))
            options = extended
            if not options:
                break
        if options and (best is None or (track.wrong_way, min(options)[0]) < best[0]):
            cost, distances = min(options)
            best = ((track.wrong_way, cost), Route(index, backwards, track, list(zip(pattern, distances))))
    return best[1] if best else None


def upcoming_stops(route: Route, predictions: list, dwell_of=None) -> list:
    """Associe les prévisions aux arrêts : [(distance, arrivée, départ, durée d'arrêt habituelle)].

    `predictions` : [(stop_id, arrivée ou None, départ ou None)], dans l'ordre du parcours ;
    `dwell_of(stop_id)` : durée habituelle d'un arrêt, en secondes.
    """
    result = []
    end = len(route.stops)
    # À rebours : sur une boucle, le quai de départ est aussi celui d'arrivée.
    for stop_id, arrival, departure in reversed(predictions):
        for i in range(end - 1, -1, -1):
            if route.stops[i][0] == stop_id:
                dwell = dwell_of(stop_id) if dwell_of else DEFAULT_DWELL_S
                result.append((route.stops[i][1], arrival, departure, dwell))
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
        (d for d, arrival, departure, _ in stops if (departure or arrival or 0) >= time), None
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
    for stop, arrival, departure, dwell in stops:
        # Pour un arrêt à venir, la TaM annonce la même heure d'arrivée et de départ.
        announced = departure if departure and (not arrival or departure > arrival) else None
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
            dwell_until = max(announced, time) if announced else time + dwell
        else:
            # Déjà à quai : il repart après l'arrêt habituel, sauf s'il roule déjà au-delà.
            leaving = announced or (arrival or time) + dwell
            dwell_until = time if rolling else max(leaving, time)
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


class Move:
    """Mouvement prévu d'un véhicule, depuis sa dernière position connue."""

    def __init__(self, route: Route, distance: float, time: float, legs: list):
        self.route, self.distance, self.time, self.legs = route, distance, time, legs
        self.advances = None  # avance apprise toutes les STEP_S secondes, préférée aux étapes prévues
        self.is_held = False  # arrêté depuis longtemps : il reste là jusqu'à un relevé contraire
        self.waits = []  # [(début, durée)], du plus ancien au plus récent

    def at(self, time: float) -> float:
        if self.is_held:
            return self.distance
        for start, duration in reversed(self.waits):
            if time > start:
                time = max(start, time - duration)
        time = min(time, self.time + MAX_EXTRAPOLATION_S)
        if self.advances is None:
            return distance_at(self.legs, self.distance, time)
        position = max(time - self.time, 0) / STEP_S
        index = min(int(position), len(self.advances) - 2)
        before, after = self.advances[index : index + 2]
        return self.distance + before + (after - before) * min(position - index, 1)

    def sample(self, now: float) -> dict:
        """Distances prévues sur la voie toutes les STEP_S secondes, à partir de maintenant."""
        start = int(now) - STEP_S
        times = range(start, start + STEP_S + HORIZON_S + 1, STEP_S)
        distances = [self.at(t) for t in times]
        detour = self.route.detour
        # Le navigateur ne connaît que la voie entière : on lui donne la portion à sauter.
        skip = {"skip": [round(detour.start), round(detour.end)]} if detour else {}
        return {
            "path": self.route.path_index,
            "backwards": self.route.backwards,
            "learned": self.advances is not None and not self.is_held,
            "held": self.is_held,
            "start": start,
            "step": STEP_S,
            "distances": [round(detour.on_whole(d) if detour else d) for d in distances],
            **skip,
        }


def foresee(route: Route, vehicle, predictions: list, dwell_of=None) -> Move | None:
    """`vehicle` : (lat, lon, vitesse en m/s, heure de la position) ; None s'il n'est pas sur la voie."""
    lat, lon, speed, time = vehicle
    stops = upcoming_stops(route, predictions, dwell_of)
    distance = locate(route, lat, lon, stops, time)
    if distance is None:
        return None
    return Move(route, distance, time, plan(distance, speed, time, stops))


def occupations(move: Move, end: int) -> list:
    """Voies uniques empruntées avant `end` : [(entrée ou -inf s'il y est déjà, sortie, voie unique)]."""
    result = []
    times = range(int(move.time), end + 1)
    distances = [move.at(t) for t in times]
    for single in move.route.track.singles:
        first, last = single.start - CLEARANCE_M, single.end + CLEARANCE_M
        inside = [t for t, distance in zip(times, distances) if first < distance < last]
        if inside:
            enter = -math.inf if first < move.distance < last else inside[0] - 1
            result.append((enter, inside[-1] + 1, single))
    return result


def take_turns(moves: list, now: float) -> None:
    """Sur une voie unique, la seconde rame attend à l'entrée que celle d'en face soit sortie.

    La signalisation l'impose ; chaque mouvement étant prévu séparément, il faut l'ajouter.
    """
    end = int(now) + HORIZON_S
    planned = [(m, occupations(m, end)) for m in moves if m.route.track.singles]
    for _ in range(MAX_TURNS):
        claims = {}
        for move, taken in planned:
            for enter, leave, single in taken:
                claims.setdefault(single.ends, []).append((enter, leave, single.entry, move))
        for group in claims.values():
            group.sort(key=lambda claim: claim[:2])
            meeting = next(
                (
                    (leave, other[0], other[3])
                    for i, (_, leave, entry, _) in enumerate(group)
                    for other in group[i + 1 :]
                    # Déjà engagées toutes les deux : une position est fausse, on ne tranche pas.
                    if other[2] != entry and -math.inf < other[0] < leave
                ),
                None,
            )
            if meeting:
                leave, enter, move = meeting
                move.waits.append((enter, leave - enter))
                planned = [(m, occupations(m, end) if m is move else taken) for m, taken in planned]
                break
        else:
            return


def estimate(route: Route, vehicle, predictions: list, now: float) -> dict | None:
    """Trajectoire d'un véhicule considéré seul."""
    move = foresee(route, vehicle, predictions)
    return move and move.sample(now)
