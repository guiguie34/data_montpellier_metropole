"""Détours d'un tracé officiel que seules certaines courses de la ligne parcourent.

Sur la ligne 13, un bus sur deux dessert un arrêt au fond d'une impasse. Le tracé publié y entre toujours : sans
correction, les autres bus y seraient affichés, puis sembleraient sauter 840 m.
"""

import math
from dataclasses import dataclass, replace

import numpy as np

from .motion import Route, Track, _meters

LINES = {"13"}  # seule ligne où les positions enregistrées l'ont confirmé
STEP_M = 10
TOUCHING_M = 30  # écart entre l'aller et le retour du détour
MIN_DETOUR_M = 150
EDGE_M = 30  # un arrêt aussi près d'un bout n'est pas au fond du détour


@dataclass(frozen=True)
class Detour:
    """Portion retirée d'une voie : repères sur la voie entière, et longueur du raccord qui la remplace."""

    start: float
    end: float
    join: float
    whole: Track

    def on_whole(self, distance: float) -> float:
        """Même endroit sur la voie entière."""
        return distance if distance <= self.start else self.end + max(0.0, distance - self.start - self.join)

    def on_short(self, distance: float) -> float:
        """Même endroit sur la voie raccourcie, hors du détour."""
        return distance if distance <= self.start else distance - self.end + self.start + self.join


def find_detour(track: Track, before: float, after: float) -> tuple | None:
    """Plus long aller-retour entre deux arrêts consécutifs : (début, fin), ou None."""
    count = int((after - before) / STEP_M)
    places = [before + i * STEP_M for i in range(count)]
    points = [track.point(d) for d in places]
    best = None
    for i in range(count):
        for j in range(i + MIN_DETOUR_M // STEP_M, count):
            apart = math.hypot(*_meters(*points[i], *points[j]))
            saved = (j - i) * STEP_M - 2 * apart  # à gain égal, le raccord le plus court
            if apart <= TOUCHING_M and (best is None or saved > best[0]):
                best = saved, places[i], places[j]
    return best and best[1:]


def without_detour(route: Route, served: set) -> Route:
    """Parcours sans le détour où il n'a pas d'arrêt, si une autre course en a un (`served` : leurs distances)."""
    for (_, before), (_, after) in zip(route.stops, route.stops[1:]):
        if not any(before < d < after for d in served):
            continue
        found = find_detour(route.track, before, after)
        if found is None or not any(found[0] + EDGE_M < d < found[1] - EDGE_M for d in served):
            continue
        start, end = found
        track = route.track
        ends = [track.point(start), track.point(end)]
        known = list(zip(track.points, track.starts))
        short = Track([p for p, d in known if d < start] + ends + [p for p, d in known if d > end])
        detour = Detour(start, end, math.hypot(*_meters(*ends[0], *ends[1])), track)
        stops = [(stop_id, detour.on_short(d)) for stop_id, d in route.stops]
        return replace(route, track=short, stops=stops, detour=detour)
    return route


def share(rows: np.ndarray, detour: Detour, *, to_short: bool) -> np.ndarray:
    """Exemples d'une variante (voir `habits.learn`) valables pour l'autre : ceux qui ne touchent pas au détour."""
    if to_short:
        first, last, shift = detour.start, detour.end, detour.start + detour.join - detour.end
    else:
        first, last, shift = detour.start, detour.start + detour.join, detour.end - detour.start - detour.join
    begin, finish = rows[:, 0], rows[:, 0] + rows[:, 4]
    kept = rows[(np.maximum(begin, finish) <= first) | (np.minimum(begin, finish) >= last)].copy()
    kept[kept[:, 0] >= last, 0] += shift
    return kept
