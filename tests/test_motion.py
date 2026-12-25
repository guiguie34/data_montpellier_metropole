import pytest

from backend import motion
from backend.motion import Track, estimate, match_route, orient

NOW = 1_800_000_000
# Voie droite vers l'est : 0,01° de longitude font environ 805 m à cette latitude.
LINE = [[3.80 + i / 1000, 43.6] for i in range(41)]
STOPS = {"A": (43.6, 3.80), "B": (43.6001, 3.82), "C": (43.6, 3.84)}


def route(pattern, paths=(LINE,), stops=STOPS):
    return match_route(
        pattern,
        orient(list(paths)),
        lambda track, s: track.project(*stops[s], motion.MAX_STOP_OFFSET_M),
    )


def at(result, time):
    return result["distances"][(time - result["start"]) // result["step"]]


def test_route_is_matched_in_both_directions():
    forward, back = route(("A", "B", "C")), route(("C", "B", "A"))
    assert (forward.backwards, back.backwards) == (False, True)
    distances = [d for _, d in back.stops]
    assert distances == sorted(distances)


def test_route_rejects_a_track_missing_a_stop():
    assert route(("A", "X"), stops={**STOPS, "X": (43.7, 3.82)}) is None


def test_loop_can_cross_the_seam():
    square = [[3.80, 43.60], [3.81, 43.60], [3.81, 43.61], [3.80, 43.61], [3.80, 43.60]]
    stops = {"P": (43.605, 3.80), "Q": (43.60, 3.805), "R": (43.605, 3.81)}
    found = route(("P", "Q", "R", "P"), [square], stops)
    distances = [d for _, d in found.stops]
    assert distances == sorted(distances)
    assert distances[-1] - distances[0] == pytest.approx(Track(square).length, rel=0.01)


def test_moving_tram_arrives_on_time_then_waits():
    r = route(("A", "B", "C"))
    stop_b = r.stops[1][1]
    # À 400 m de B, à 10 m/s, arrivée prévue 40 s plus tard.
    vehicle = (43.6, 3.815, 10, NOW)
    result = estimate(r, vehicle, [("B", NOW + 40, NOW + 60), ("C", NOW + 200, None)], NOW)
    assert at(result, NOW) == pytest.approx(stop_b / 2 * 1.5, abs=5)
    assert at(result, NOW + 20) > at(result, NOW) + 100
    assert at(result, NOW + 40) == pytest.approx(stop_b, abs=2)
    assert at(result, NOW + 60) == pytest.approx(stop_b, abs=2)
    assert result["distances"] == sorted(result["distances"])


def test_tram_at_platform_leaves_at_departure_time():
    r = route(("A", "B", "C"))
    vehicle = (43.6, 3.82, 0, NOW)
    result = estimate(r, vehicle, [("B", NOW - 5, NOW + 30), ("C", NOW + 130, None)], NOW)
    assert at(result, NOW + 30) == at(result, NOW)
    assert at(result, NOW + 60) > at(result, NOW) + 100


def test_estimate_freezes_without_fresh_signal():
    r = route(("A", "B", "C"))
    vehicle = (43.6, 3.801, 10, NOW - 300)
    result = estimate(r, vehicle, [("C", NOW + 600, None)], NOW)
    assert len(set(result["distances"])) == 1


def test_late_prediction_never_exceeds_top_speed():
    r = route(("A", "B", "C"))
    result = estimate(r, (43.6, 3.801, 5, NOW), [("C", NOW + 5, None)], NOW)
    steps = zip(result["distances"], result["distances"][1:])
    # La marche moyenne est plafonnée ; accélérer et freiner laisse une petite marge au-dessus.
    assert max(b - a for a, b in steps) / result["step"] < motion.MAX_SPEED * 1.2


def test_vehicle_off_the_track_is_not_estimated():
    assert estimate(route(("A", "B")), (43.61, 3.81, 5, NOW), [("B", NOW + 60, None)], NOW) is None
