import math

import pytest

from backend import junctions
from backend.junctions import give_way, link_junctions
from backend.motion import MAX_EXTRAPOLATION_S, STEP_S, Move, Route, Track

NOW = 1_000_000
LAT = 43.6
M_LON = 1 / (6_371_000 * math.radians(1) * math.cos(math.radians(LAT)))
M_LAT = 1 / (6_371_000 * math.radians(1))


def track(*points):
    """Voie passant par des points donnés en mètres."""
    return Track([[3.88 + x * M_LON, LAT + y * M_LAT] for x, y in points])


def tram(on, distance, speed=10, stops=(), time=NOW):
    move = Move(Route(0, False, on, list(stops)), distance, time, [])
    move.advances = [speed * STEP_S * i for i in range(MAX_EXTRAPOLATION_S // STEP_S + 1)]
    return move


def merging():
    """Deux branches qui se rejoignent à 1 000 m de leur départ, puis roulent ensemble."""
    main, branch = track((0, 0), (2000, 0)), track((200, -600), (1000, 0), (2000, 0))
    link_junctions([main, branch])
    return main, branch


def test_branches_meet_once_and_know_each_other():
    main, branch = merging()
    [(here, other, there)] = main.junctions
    assert other is branch and [here, there] == pytest.approx([1000, 1000], abs=15)
    assert branch.junctions == [(there, main, here)]


def test_crossing_is_found_but_not_the_other_way_of_the_same_line():
    east, west = track((0, 0), (2000, 0)), track((2000, 4), (0, 4))
    crossing = track((1000, -500), (1000, 500))
    link_junctions([east, west, crossing])
    assert [other for _, other, _ in east.junctions] == [crossing]
    assert sorted(there for _, _, there in crossing.junctions) == pytest.approx([1000, 1000], abs=10)
    # La même ligne dans l'autre sens, qui ondule au point de toucher la première.
    wavy = track((2000, 4), (1200, -1), (1000, 3), (0, 4))
    link_junctions([east, wavy])
    assert east.junctions == wavy.junctions == []


def test_branches_leaving_each_other_do_not_meet():
    main, branch = track((0, 0), (2000, 0)), track((0, 0), (1000, 0), (1800, -600))
    link_junctions([main, branch])
    assert main.junctions == []


def occupied(move, junction, t):
    return junction - junctions.ENTER_M < move.at(t) < junction + junctions.LEAVE_M


@pytest.mark.parametrize("order", (1, -1))
def test_the_first_one_passes_and_the_other_waits_before_the_junction(order):
    main, branch = merging()
    first, second = tram(main, 700), tram(branch, 640)
    alone = second.at(NOW + 80)
    give_way([first, second][::order], NOW)
    [(here, _, there)] = main.junctions
    assert not first.waits and len(second.waits) == 1
    for t in range(NOW, NOW + 90):
        assert not (occupied(first, here, t) and occupied(second, there, t))
        assert second.at(t + 1) >= second.at(t)
    assert second.at(second.waits[0][0] + 1) == pytest.approx(there - junctions.HOLD_M, abs=11)
    assert there < second.at(NOW + 80) < alone  # il repart une fois l'aiguillage dégagé


def test_waiting_happens_at_the_platform_when_there_is_one():
    main, branch = merging()
    second = tram(branch, 640, stops=[("Quai", 900)])
    give_way([tram(main, 700), second], NOW)
    assert second.at(second.waits[0][0] + 1) == pytest.approx(900, abs=11)


def test_trams_far_apart_or_already_engaged_are_left_alone():
    main, branch = merging()
    for here, there in ((700, 300), (1005, 995), (1100, 900)):
        moves = [tram(main, here), tram(branch, there)]
        give_way(moves, NOW)
        assert not any(move.waits for move in moves)


def test_a_tram_held_on_the_junction_blocks_the_other():
    main, branch = merging()
    held, second = tram(main, 1000), tram(branch, 800)
    held.is_held = True
    give_way([held, second], NOW)
    assert second.at(NOW + 89) < 1000 - junctions.ENTER_M


def test_a_priority_platform_goes_first_even_when_slightly_late(monkeypatch):
    monkeypatch.setattr(junctions, "HEAD_STARTS", {"P": 45})
    main, branch = merging()
    usual, favored = tram(main, 700), tram(branch, 640, stops=[("P", 880)])
    give_way([usual, favored], NOW)
    assert usual.waits and not favored.waits


def test_platforms_are_found_whatever_the_lap_of_a_loop():
    points = [[3.88, 43.60], [3.89, 43.60], [3.89, 43.61], [3.88, 43.61], [3.88, 43.60]]
    loop = Track(points, closed=True)
    move = tram(loop, 500, stops=[("Quai", loop.lap + 900)])
    passing = junctions._Passing(move, NOW + 90)
    [(stop, gap)] = passing.platforms(1000)
    assert stop == "Quai" and gap == pytest.approx(100)


def test_on_a_tie_the_first_of_the_list_passes_whatever_its_address():
    main, branch = merging()
    [(here, _, there)] = main.junctions
    for _ in range(20):
        a, b = tram(main, here - 300), tram(branch, there - 300)
        for moves in ([a, b], [tram(branch, there - 300), tram(main, here - 300)]):
            give_way(moves, NOW)
            assert not moves[0].waits and moves[1].waits
