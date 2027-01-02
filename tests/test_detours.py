"""Ligne dont une partie des courses dessert un arrêt au fond d'une impasse."""

import numpy as np
import pytest

from backend.detours import share, without_detour
from backend.habits import BUS, Habits, learn, track_key
from backend.motion import Move, Route, Track

LON, LAT = 1 / 80_527, 1 / 111_195  # degrés pour un mètre à cette latitude


def at(east, north):
    return [3.8 + east * LON, 43.6 + north * LAT]


# 1 km tout droit, une impasse de 400 m prise à l'aller et au retour, puis encore 1 km.
TRACK = Track([at(0, 0), at(1000, 0), at(1000, 400), at(1010, 400), at(1010, 0), at(2010, 0)])
WHOLE = Route(0, False, TRACK, [("A", 0), ("fond", 400 + 1000), ("B", 2800)])
DIRECT = Route(0, False, TRACK, [("A", 0), ("B", 2800)])
SERVED = {0, 1400, 2800}
SHORT = without_detour(DIRECT, SERVED)


def test_only_a_trip_without_the_stop_loses_the_detour():
    assert SHORT.track.length == pytest.approx(2010, abs=5)
    assert SHORT.stops[1][1] == pytest.approx(2000, abs=5)
    assert without_detour(WHOLE, SERVED) is WHOLE
    assert without_detour(DIRECT, {0, 2800}) is DIRECT  # aucune course n'y a d'arrêt : rien ne dit qu'on l'évite


def test_published_distances_stay_on_the_whole_track():
    move = Move(SHORT, 900, 0, [])
    move.advances = [50.0 * i for i in range(19)]
    sample = move.sample(5)
    start, end = sample["skip"]
    assert sample["distances"][:2] == [900, 950]
    assert not any(start < d < end for d in sample["distances"])
    for d in (100, 999, 1500, 2000):
        assert TRACK.point(SHORT.detour.on_whole(d)) == pytest.approx(SHORT.track.point(d), abs=1e-7)
        assert SHORT.detour.on_short(SHORT.detour.on_whole(d)) == pytest.approx(d)
    assert "skip" not in Move(WHOLE, 900, 0, []).sample(5)


def test_both_variants_learn_from_each_other_outside_the_detour():
    def ride(trip, track, start):
        return [(trip, "1", start + t, *reversed(track.point(20 + 10 * t)), 10.0) for t in range(0, 190, 10)]

    routes = {f"D{i}": ("13", SHORT) for i in range(20)} | {f"F{i}": ("13", WHOLE) for i in range(20)}
    whole, short = track_key("13", WHOLE), track_key("13", SHORT)
    rows = sorted(row for i in range(20) for row in ride(f"D{i}", SHORT.track, 1000 * i))
    habits = Habits([learn(rows, routes)])
    # Aucun bus n'est allé au fond : on connaît l'allure sur la partie commune, pas celle du détour.
    assert habits.advances(whole, 300, 10, 0, BUS)[6] == pytest.approx(300, abs=5)
    assert habits.advances(whole, 1400, 10, 0, BUS) is None
    # Celui qui évite l'impasse la dépasse sans ralentir.
    assert habits.advances(short, 900, 10, 0, BUS)[6] == pytest.approx(300, abs=5)


def test_examples_touching_the_detour_are_not_shared():
    detour = SHORT.detour
    rows = np.array([[d, 10, 0, 30, 300] for d in (100, 900, 1200, 2000)], dtype=np.float32)
    kept = share(rows, detour, to_short=True)
    assert kept[:, 0].tolist() == pytest.approx([100, detour.on_short(2000)], abs=0.5)
    back = share(kept, detour, to_short=False)
    assert back[:, 0].tolist() == pytest.approx([100, 2000], abs=0.5)
