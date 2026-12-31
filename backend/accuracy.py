"""Précision observée des positions estimées entre deux relevés de la TaM.

À chaque nouveau relevé d'une course, on compare la position réelle sur la voie à celle qu'on
affichait à cet instant. Les écarts des trente dernières
minutes sont gardés en mémoire dans le collecteur pour la fiche du véhicule.
"""

import math
from collections import deque
from dataclasses import dataclass, field

from .motion import MAX_EXTRAPOLATION_S, Move

WINDOW_S = 30 * 60  # fenêtre d'historique affichée sur la fiche
KEPT_MOVES = 12  # derniers calculs gardés, bien plus que le retard d'un relevé
MAX_UNREAD = 5000  # écarts en attente d'enregistrement
FORGET_S = 10 * 60  # course disparue au-delà : oubliée pour borner la mémoire


@dataclass
class _State:
    seen: float
    moves: deque = field(default_factory=lambda: deque(maxlen=KEPT_MOVES))  # [(heure du calcul, Move)]
    points: deque = field(default_factory=deque)


class Accuracy:
    """Écarts récents entre positions prévues et positions relevées ensuite, par course."""

    def __init__(self):
        self._trips: dict[str, _State] = {}
        self._unread: deque = deque(maxlen=MAX_UNREAD)  # [(course, position apprise, écart en m)]
        self._now: float | None = None
        self._last_prune: float | None = None

    def follow(self, trip: str, move: Move, now: float) -> None:
        """Garde le mouvement prévu d'une course et, à chaque nouveau relevé, l'écart constaté."""
        if not math.isfinite(now) or not math.isfinite(move.time):
            return
        self._now = now
        if now != self._last_prune:
            self._prune_trips(now)
            self._last_prune = now

        state = self._trips.setdefault(trip, _State(seen=now))
        state.seen = now
        latest = state.moves[-1][1].time if state.moves else -math.inf
        if move.time < latest:
            return  # relevé arrivé dans le désordre
        if move.time > latest:
            self._compare(trip, state, move)
        state.moves.append((now, move))
        self._trim_points(state.points, now)

    def _compare(self, trip: str, state: _State, move: Move) -> None:
        """Ajoute l'écart entre le relevé et la position qu'on affichait à cette heure-là."""
        # Un relevé arrive 15 à 30 s après son heure : les calculs faits entre-temps ne comptent pas.
        shown = [previous for made, previous in state.moves if made <= move.time]
        if not shown:
            return
        previous, track = shown[-1], move.route.track
        if previous.route.track is not track or move.time - previous.time > MAX_EXTRAPOLATION_S:
            return
        error = previous.at(move.time) - move.distance
        if track.lap:
            error = (error + track.lap / 2) % track.lap - track.lap / 2
        if math.isfinite(error):
            state.points.append((int(move.time), round(error)))
            learned = previous.advances is not None and not previous.is_held
            self._unread.append((trip, learned, error))

    def take_new(self) -> list[tuple[str, bool, float]]:
        """Écarts constatés depuis le dernier appel, rendus une seule fois : `[(course, apprise, mètres)]`."""
        taken = list(self._unread)
        self._unread.clear()
        return taken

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
