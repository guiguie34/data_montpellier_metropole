"""Précision observée des positions estimées entre deux relevés de la TaM.

À chaque nouveau relevé d'une course, on compare la position réelle sur la voie à celle que
notre dernier mouvement prévu annonçait pour cet instant. Les écarts des trente dernières
minutes sont gardés en mémoire dans le collecteur pour la fiche du véhicule.
"""

import math
from collections import deque
from dataclasses import dataclass, field

from .motion import MAX_EXTRAPOLATION_S, Move

WINDOW_S = 30 * 60  # fenêtre d'historique affichée sur la fiche
FORGET_S = 10 * 60  # course disparue au-delà : oubliée pour borner la mémoire


@dataclass
class _State:
    move: Move
    seen: float
    points: deque = field(default_factory=deque)


class Accuracy:
    """Écarts récents entre positions prévues et positions relevées ensuite, par course."""

    def __init__(self):
        self._trips: dict[str, _State] = {}
        self._now: float | None = None
        self._last_prune: float | None = None

    def follow(self, trip: str, move: Move, now: float) -> None:
        """Enregistre le dernier mouvement prévu d'une course et l'écart éventuel avec le précédent."""
        if not math.isfinite(now) or not math.isfinite(move.time):
            return
        self._now = now
        if now != self._last_prune:
            self._prune_trips(now)
            self._last_prune = now

        state = self._trips.get(trip)
        if state is None:
            self._trips[trip] = _State(move=move, seen=now)
            return

        state.seen = now
        previous = state.move
        if move.time > previous.time:
            gap = move.time - previous.time
            same_track = (
                previous.route is not None
                and move.route is not None
                and previous.route.track == move.route.track
            )
            if same_track and gap <= MAX_EXTRAPOLATION_S:
                error = previous.at(move.time) - move.distance
                if math.isfinite(error):
                    lap = move.route.track.lap
                    if lap:
                        error = (error + lap / 2) % lap - lap / 2
                    if math.isfinite(error):
                        state.points.append((int(move.time), round(error)))
            state.move = move
        elif move.time == previous.time:
            # Même relevé TaM recalculé (prévisions ou attentes mises à jour) : remplace sans point.
            state.move = move

        self._trim_points(state.points, now)

    def recent(self, trip: str) -> list[list[int]]:
        """Écarts des 30 dernières minutes : `[[heure entière, écart en mètres], ...]`, du plus ancien au plus récent."""
        state = self._trips.get(trip)
        if state is None:
            return []
        if self._now is not None:
            self._trim_points(state.points, self._now)
        return [[t, error] for t, error in state.points]

    def _prune_trips(self, now: float) -> None:
        stale = [trip for trip, state in self._trips.items() if now - state.seen > FORGET_S]
        for trip in stale:
            del self._trips[trip]

    @staticmethod
    def _trim_points(points: deque, now: float) -> None:
        cutoff = now - WINDOW_S
        while points and points[0][0] < cutoff:
            points.popleft()
