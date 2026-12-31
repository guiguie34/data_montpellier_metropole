"""Aiguillages : où deux voies se rejoignent ou se croisent, et qui y attend.

Chaque tram est prévu séparément ; sans cette règle, deux trams s'affichent l'un sur l'autre.
"""

import math
from bisect import bisect_left, bisect_right
from collections import defaultdict

import numpy as np

from .motion import HORIZON_S, Move, Track, _meters

ORIGIN = 3.88, 43.61  # centre de Montpellier
SAMPLE_M = 5
COARSE = 8  # un point sur huit pour repérer d'abord les voies proches
NEAR_M = 60
JOINED_M = 3  # deux voies de même sens plus proches que cela n'en font qu'une
TWIN_MARGIN_M = 9  # voies qui s'écartent davantage : ce ne sont pas les deux sens d'une même ligne
SAME_PLACE_M = 70

HOLD_M = 60  # on attend à cette distance, sauf si un quai précède de peu l'aiguillage
PLATFORM_M = (15, 150)
ENTER_M, LEAVE_M = 12, 35  # aiguillage occupé, autour du point commun
MARGIN_S = 5
SIGHT_M = 450  # au-delà, le tram n'arrivera pas à temps pour gêner
MAX_YIELDS = 100
# Secondes d'avance accordées aux trams venant de ces quais. Georges Frêche vers Rives du Lez : la 4
# passe presque toujours devant les 1 et 3 à Moularès, même en arrivant un peu après eux.
HEAD_STARTS = {"43141": 45}


def link_junctions(tracks: list) -> None:
    """Note sur chaque voie ses points communs avec les autres : [(distance, autre voie, distance)]."""
    shapes = [_sampled(track) for track in tracks]
    for track in tracks:
        track.junctions = []
    for i, first in enumerate(shapes):
        for j in range(i):
            for here, there in _meetings(first, shapes[j]):
                tracks[i].junctions.append((here, tracks[j], there))
                tracks[j].junctions.append((there, tracks[i], here))


def _sampled(track: Track) -> tuple:
    """Distances, points en mètres et directions, à intervalle régulier."""
    points = np.array([_meters(*ORIGIN, *point) for point in track.points])
    at = np.arange(0, track.length, SAMPLE_M)
    places = np.stack([np.interp(at, track.starts, points[:, k]) for k in (0, 1)], axis=1)
    if len(at) < 2:
        return at, places, np.zeros_like(places)
    ahead = np.gradient(places, axis=0)
    ahead /= np.linalg.norm(ahead, axis=1)[:, None] + 1e-9
    return at, places.astype(np.float32), ahead.astype(np.float32)  # moitié moins de mémoire


def _meetings(first: tuple, second: tuple) -> list:
    """Jonctions, puis croisements, entre deux voies : [(distance sur l'une, sur l'autre)]."""
    kept = _close_parts(first, second), _close_parts(second, first)
    if not len(kept[0]) or not len(kept[1]):
        return []
    (at, a, ahead), (there, b, facing) = (
        [values[rows] for values in shape] for shape, rows in zip((first, second), kept)
    )
    gaps = np.hypot(a[:, None, 0] - b[None, :, 0], a[:, None, 1] - b[None, :, 1])
    same_way = np.where(ahead @ facing.T > 0.8, gaps, 999)
    found = [
        *((at[i], there[j]) for i, j in _merges(same_way)),
        *((at[i], there[j]) for j, i in _merges(same_way.T)),
        *((at[i], there[j]) for i, j in _crossings(a, b, ahead, facing, gaps, same_way)),
    ]
    result = []
    for x, y in found:
        if all(abs(x - u) > SAME_PLACE_M or abs(y - v) > SAME_PLACE_M for u, v in result):
            result.append((float(x), float(y)))
    return result


def _close_parts(shape: tuple, other: tuple) -> np.ndarray:
    """Indices des points d'une voie qui passent près de l'autre, avec leurs abords."""
    a, b = shape[1][::COARSE], other[1][::COARSE]
    gaps = np.hypot(a[:, None, 0] - b[None, :, 0], a[:, None, 1] - b[None, :, 1])
    near = np.flatnonzero(gaps.min(axis=1) < NEAR_M)
    rows = (near[:, None] * COARSE + np.arange(-4 * COARSE, 4 * COARSE + 1)).ravel()
    return np.unique(rows[(rows >= 0) & (rows < len(shape[0]))])


def _merges(gaps: np.ndarray) -> list:
    """Points où une voie en rejoint une autre, de même sens, dont elle était éloignée."""
    closest = gaps.min(axis=1)
    return [
        (i, int(gaps[i].argmin()))
        for i in range(8, len(closest) - 12)
        if closest[i] < JOINED_M <= closest[i - 1]
        and closest[i - 8] > 7
        and (closest[i : i + 12] < 4.5).all()
    ]


def _crossings(a, b, ahead, facing, gaps, same_way) -> list:
    """Points où deux voies se coupent, sauf les deux sens d'une même ligne, côte à côte."""
    i, j = np.nonzero(gaps[:-1, :-1] < 8)
    u, v, w = a[i + 1] - a[i], b[j + 1] - b[j], b[j] - a[i]
    area = u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]
    safe = np.where(np.abs(area) > 1e-6, area, np.inf)
    x = (w[:, 0] * v[:, 1] - w[:, 1] * v[:, 0]) / safe
    y = (w[:, 0] * u[:, 1] - w[:, 1] * u[:, 0]) / safe
    angle = np.abs((ahead[i] * facing[j]).sum(axis=1))
    # Un peu de marge : deux voies peuvent se couper juste entre deux segments.
    inside = (x > -0.01) & (x < 1.01) & (y > -0.01) & (y < 1.01)
    cut = np.isfinite(safe) & inside & (angle < 0.995)
    from_a, from_b = gaps.min(axis=1), gaps.min(axis=0)
    together = same_way.min(axis=1)  # voies confondues juste avant : elles se séparent ici
    return [
        (p, q)
        for p, q in zip(i[cut].tolist(), j[cut].tolist())
        if together[max(0, p - 8)] >= JOINED_M
        and from_a[max(0, p - 24) : p + 25].max() > TWIN_MARGIN_M
        and from_b[max(0, q - 24) : q + 25].max() > TWIN_MARGIN_M
    ]


class _Passing:
    """Mouvement d'un tram seconde par seconde, pour savoir quand il passe un point."""

    def __init__(self, move: Move, end: int):
        self.move, self.end, self.start = move, end, int(move.time)
        self.refresh()

    def refresh(self) -> None:
        self.distances = [self.move.at(t) for t in range(self.start, self.end + 1)]

    def reaches(self, distance: float) -> float | None:
        index = bisect_left(self.distances, distance)
        return self.start + index if index < len(self.distances) else None

    def occupies(self, junction: float) -> tuple | None:
        """(entrée ou -inf s'il y est déjà, sortie), ou None s'il n'y arrive pas à temps."""
        enter = self.reaches(junction - ENTER_M)
        if enter is None or self.move.distance > junction + LEAVE_M:
            return None
        leave = self.reaches(junction + LEAVE_M)
        if leave is None:
            # Il y est à l'arrêt, ou la prévision se termine là : elle ne dit pas quand il en sort.
            leave = self.end if self.move.is_held else min(enter + LEAVE_M // 3, self.end)
        return (-math.inf if self.move.distance >= junction - ENTER_M else enter), leave

    def head_start(self, junction: float) -> float:
        """Avance accordée à un tram prioritaire, d'après le quai dont il vient."""
        return max((HEAD_STARTS.get(stop, 0) for stop, _ in self.platforms(junction)), default=0)

    def platforms(self, junction: float) -> list:
        """Quais qui précèdent de peu l'aiguillage : [(stop_id, mètres avant lui)]."""
        route = self.move.route
        nearest, farthest = PLATFORM_M
        # Sur une boucle, les quais et le tram peuvent être comptés sur deux tours différents.
        gaps = [(stop, route.track.place(junction - d)) for stop, d in route.stops]
        return [(stop, gap) for stop, gap in gaps if nearest < gap < farthest]

    def wait(self, junction: float, until: float) -> bool:
        """Attend au quai qui précède, sinon un peu avant l'aiguillage."""
        gap = min((gap for _, gap in self.platforms(junction)), default=HOLD_M)
        hold = max(junction - gap, self.move.distance)
        # Dernier instant où il y est encore : un arrêt à quai n'est ainsi pas compté deux fois.
        start = max(self.start + bisect_right(self.distances, hold) - 1, self.move.time)
        if until <= start:
            return False
        self.move.waits.append((start, until - start))
        self.refresh()
        return True


def give_way(moves: list, now: float) -> None:
    """À un aiguillage, le premier arrivé passe ; l'autre attend qu'il l'ait dégagé.

    À égalité, le premier de la liste passe : elle doit garder le même ordre d'un relevé à l'autre.
    """
    end = int(now) + HORIZON_S
    trams = [_Passing(m, end) for m in moves if m.route.track.junctions]
    by_track = defaultdict(list)
    for rank, tram in enumerate(trams):
        by_track[id(tram.move.route.track)].append((rank, tram))
    pairs = [
        (tram, here, other, there)
        for rank, tram in enumerate(trams)
        for here, track, there in tram.move.route.track.junctions
        if -LEAVE_M < here - tram.move.distance < SIGHT_M
        for other_rank, other in by_track[id(track)]
        if rank < other_rank and -LEAVE_M < there - other.move.distance < SIGHT_M
    ]
    settled = set()
    for _ in range(MAX_YIELDS):
        meetings = []
        for index, (tram, here, other, there) in enumerate(pairs):
            mine, its = tram.occupies(here), other.occupies(there)
            if index in settled or mine is None or its is None:
                continue
            goes_first = mine[0] - tram.head_start(here) <= its[0] - other.head_start(there)
            (enter, leave), (after, _) = (mine, its) if goes_first else (its, mine)
            # Déjà engagés tous les deux : une position est fausse, on ne tranche pas.
            if -math.inf < after < leave + MARGIN_S:
                second = (other, there) if goes_first else (tram, here)
                meetings.append((enter, index, leave, second))
        if not meetings:
            return
        _, index, leave, (second, junction) = min(meetings, key=lambda m: m[:2])
        if not second.wait(junction, leave + MARGIN_S):
            settled.add(index)
