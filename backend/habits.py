"""Avance habituelle d'un tram ou d'un bus, apprise des positions enregistrées.

Un tram vu ici, à cette vitesse et arrêté depuis tant de secondes : on cherche les trams déjà vus
dans la même situation et on regarde où ils étaient ensuite (méthode des plus proches voisins).
"""

import math
from collections import defaultdict
from itertools import groupby
from typing import NamedTuple

import numpy as np

from .detours import share
from .motion import (
    MAX_EXTRAPOLATION_S,
    MAX_SPEED,
    MAX_VEHICLE_OFFSET_M,
    STEP_S,
    Route,
    Track,
    _meters,
)

NEIGHBORS = 15
# Écarts comptant autant l'un que l'autre dans la ressemblance entre deux situations.
DISTANCE_SCALE_M = 15
SPEED_SCALE = 1.5  # m/s
STILL_SCALE_S = 12
HORIZON_SCALE_S = 2
FAST = 15  # m/s ; au-delà, les trams se ressemblent
MAX_STILL_S = 60
STILL_M = 15  # déplacement en dessous duquel un tram n'a pas bougé (imprécision de la position)
MIN_HORIZON_S = 5
MAX_NEXT = 6  # positions suivantes retenues pour chaque situation
MAX_BACK_M = 60  # recul au-delà duquel la suite n'est plus la même course
CHUNK = 32  # paquets tenant dans le cache du processeur : deux fois plus rapide


class Likeness(NamedTuple):
    """Jusqu'où une situation passée est comparable."""

    window: float  # on ne compare qu'à des véhicules vus à cette distance au plus, en mètres
    too_different: float  # écart total au-delà duquel le dernier voisin ne ressemble plus


TRAM = Likeness(60, 9)
# Moins de passages au même endroit et des allures plus variées : il faut chercher plus loin.
BUS = Likeness(120, 20)
SEAM_M = max(TRAM.window, BUS.window)


def track_key(line_id: str, route: Route, track: Track | None = None) -> tuple:
    """La longueur change si le tracé publié est modifié : les exemples ne valent alors plus rien."""
    return line_id, route.path_index, route.backwards, round((track or route.track).length)


def project_all(track: Track, places: np.ndarray) -> list:
    """`Track.project` pour beaucoup de points (latitude, longitude) à la fois."""
    points, starts = np.array(track.points), np.array(track.starts)
    result = []
    for first in range(0, len(places), CHUNK):
        lat, lon = places[first : first + CHUNK].T[:, :, None]
        x, y = _planar(lat, lon, points)
        dx, dy = np.diff(x), np.diff(y)
        square = dx * dx + dy * dy
        along = -(x[:, :-1] * dx + y[:, :-1] * dy) / np.where(square > 0, square, 1)
        along = np.clip(along, 0, 1)
        offset = np.hypot(x[:, :-1] + along * dx, y[:, :-1] + along * dy)
        for i, near in enumerate(offset <= MAX_VEHICLE_OFFSET_M):
            found = np.flatnonzero(near)
            passes = np.split(found, np.flatnonzero(np.diff(found) > 1) + 1) if len(found) else []
            best = [segments[np.argmin(offset[i, segments])] for segments in passes]
            result.append([float(starts[j] + along[i, j] * np.sqrt(square[i, j])) for j in best])
    return result


def _planar(lat, lon, points: np.ndarray) -> tuple:
    """Coordonnées en mètres des points de la voie, autour de chaque position."""
    east, north = _meters(0, 0, 1, 0)[0], _meters(0, 0, 0, 1)[1]
    scale = np.cos(np.radians((lat + points[:, 1]) / 2))
    return (points[:, 0] - lon) * east * scale, (points[:, 1] - lat) * north


def _runs(sightings: list, places: dict) -> list:
    """Parcours continus d'une course : [[(heure, distance, vitesse)]]."""
    runs, current = [], []
    for time, lat, lon, speed in sightings:
        passes = places[lat, lon]
        if not passes:
            continue
        last = current[-1][1] if current else None
        ahead = [d for d in passes if last is None or d >= last - STILL_M]
        distance = min(ahead) if ahead else passes[0]
        if last is not None and distance < last - MAX_BACK_M:
            runs.append(current)
            current, last = [], None
        current.append((time, max(distance, last or 0), speed or 0))
    return [*runs, current] if current else runs


def _examples(run: list) -> list:
    """[(distance, vitesse, immobile depuis, délai, avance)] pour chaque paire de positions proches."""
    result = []
    since = 0
    for i, (time, distance, speed) in enumerate(run):
        while distance - run[since][1] >= STILL_M:
            since += 1
        still = time - run[since][0]
        for later, further, _ in run[i + 1 : i + 1 + MAX_NEXT]:
            horizon = later - time
            if horizon > MAX_EXTRAPOLATION_S:
                break
            # Plus vite que le plus rapide des trams : l'une des deux positions est fausse.
            possible = further - distance <= MAX_SPEED * horizon + STILL_M
            if horizon >= MIN_HORIZON_S and possible:
                result.append((distance, speed, still, horizon, further - distance))
    return result


def learn(positions: list, routes: dict) -> dict:
    """Exemples par voie, à partir de [(course, véhicule, heure, latitude, longitude, vitesse)] triées.

    `routes` : {course: (ligne, parcours)}. Une course inconnue ou hors de la voie est ignorée.
    """
    by_track = {}
    for (trip_id, _), sightings in groupby(positions, key=lambda p: p[:2]):
        if trip_id in routes:
            line_id, route = routes[trip_id]
            _, trips = by_track.setdefault(track_key(line_id, route), (route.track, []))
            trips.append([p[2:] for p in sightings])
    result = {}
    for key, (track, trips) in by_track.items():
        unique = sorted({(lat, lon) for trip in trips for _, lat, lon, _ in trip})
        places = dict(zip(unique, project_all(track, np.array(unique))))
        rows = [e for trip in trips for run in _runs(trip, places) for e in _examples(run)]
        if rows:
            result[key] = _on_one_lap(np.array(rows, dtype=np.float32), track)
    return _share_variants(result, routes)


def _share_variants(result: dict, routes: dict) -> dict:
    """Hors d'un détour, les bus qui le font et ceux qui l'évitent apprennent les uns des autres."""
    pairs = {
        (track_key(line_id, route), track_key(line_id, route, route.detour.whole)): route.detour
        for line_id, route in routes.values()
        if route.detour
    }
    shared = defaultdict(list)
    for (short, whole), detour in pairs.items():
        if whole in result:
            shared[short].append(share(result[whole], detour, to_short=True))
        if short in result:
            shared[whole].append(share(result[short], detour, to_short=False))
    for key, rows in shared.items():
        result[key] = np.concatenate([*([result[key]] if key in result else []), *rows])
    return result


def _on_one_lap(rows: np.ndarray, track: Track) -> np.ndarray:
    """Une boucle est doublée : ses deux tours sont le même endroit, donc les mêmes exemples."""
    if not track.lap:
        return rows
    rows[:, 0] %= track.lap
    # Les abords du raccord sont répétés de l'autre côté, pour garder tous leurs voisins.
    before, after = rows[rows[:, 0] > track.lap - SEAM_M], rows[rows[:, 0] < SEAM_M]
    shift = np.array([track.lap, 0, 0, 0, 0], dtype=np.float32)
    return np.concatenate([before - shift, rows, after + shift])


class Habits:
    """Exemples appris et immobilité des trams en service."""

    def __init__(self, examples: list = ()):
        """`examples` : résultats de `learn`, un par jour."""
        self.tracks = {}
        for key in {key for day in examples for key in day}:
            rows = np.concatenate([day[key] for day in examples if key in day])
            self.tracks[key] = rows[np.argsort(rows[:, 0], kind="stable")].T
        self.has_failed = False  # une erreur déjà signalée ne l'est pas à chaque relevé
        self._since = {}  # {course: (distance, heure)} où le tram s'est arrêté

    def __len__(self) -> int:
        return sum(rows.shape[1] for rows in self.tracks.values())

    def still(self, trip_id: str, distance: float, time: float) -> float:
        """Depuis combien de secondes ce tram n'a pas bougé."""
        known = self._since.get(trip_id)
        if known is None or abs(distance - known[0]) >= STILL_M or time < known[1]:
            known = self._since[trip_id] = distance, time
        return time - known[1]

    def forget_others(self, trip_ids) -> None:
        self._since = {trip: known for trip, known in self._since.items() if trip in trip_ids}

    def advances(
        self, key: tuple, distance: float, speed: float, still: float, likeness: Likeness = TRAM
    ) -> list | None:
        """Avance prévue toutes les STEP_S secondes, ou None si trop peu de trams se ressemblent.

        `distance` : endroit de la voie, ramené à un seul tour sur une boucle (`Track.place`).
        """
        if key not in self.tracks or not math.isfinite(speed):
            return None
        rows = self.tracks[key]
        low, high = np.searchsorted(rows[0], (distance - likeness.window, distance + likeness.window))
        if high - low < NEIGHBORS:
            return None
        distances, speeds, stills, horizons, advances = rows[:, low:high]
        gap = (
            ((distances - distance) / DISTANCE_SCALE_M) ** 2
            + ((np.minimum(speeds, FAST) - min(speed, FAST)) / SPEED_SCALE) ** 2
            + ((np.minimum(stills, MAX_STILL_S) - min(still, MAX_STILL_S)) / STILL_SCALE_S) ** 2
        )
        wanted = np.arange(STEP_S, MAX_EXTRAPOLATION_S + 1, STEP_S)[:, None]
        gap = gap + ((horizons - wanted) / HORIZON_SCALE_S) ** 2
        nearest = np.argpartition(gap, NEIGHBORS - 1, axis=1)[:, :NEIGHBORS]
        worst = np.take_along_axis(gap, nearest, axis=1).max(axis=1)
        if np.median(worst) > likeness.too_different**2:
            return None
        expected = np.median(advances[nearest], axis=1)
        return [0.0, *np.maximum.accumulate(np.maximum(expected, 0)).tolist()]
