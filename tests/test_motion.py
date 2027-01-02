from types import SimpleNamespace

import pytest
from google.transit import gtfs_realtime_pb2 as pb

from backend import motion
from backend.motion import Track, estimate, foresee, match_route, orient, take_turns
from backend.realtime import APPROACH_S, usual_dwells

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


def test_each_direction_runs_on_its_own_track():
    """Quais tous plus proches de la même voie, et voies numérisées dans n'importe quel sens."""
    north, south = ([[lon, lat] for lon, _ in LINE] for lat in (43.60003, 43.6))
    stops = {name: (43.59998, lon) for name, (_, lon) in STOPS.items()}
    for paths in ([north, south], [north[::-1], south], [south, north[::-1]], [south, north]):
        for pattern, expected in ((("A", "B", "C"), 43.6), (("C", "B", "A"), 43.60003)):
            found = route(pattern, paths, stops)
            assert paths[found.path_index][0][1] == expected
            assert found.track.points[0][0] == (3.80 if pattern[0] == "A" else 3.84)


def test_wrong_side_track_still_serves_when_the_other_misses_a_stop():
    partial = [[lon, 43.60003] for lon, _ in LINE[:21]]
    found = route(("C", "B", "A"), [LINE, partial])
    assert (found.path_index, found.backwards) == (0, True)


def test_route_never_makes_more_than_one_lap():
    """Aller-retour sur la même route : l'arrêt de l'aller est un peu plus près de la voie du retour."""
    there = [[3.80 + i / 1000, 43.6000] for i in range(21)]
    back = [[3.82 - i / 1000, 43.6002] for i in range(21)]
    stops = {
        "P": (43.6000, 3.80),
        "aller": (43.5999, 3.805),
        "Q": (43.60015, 3.81),
        "R": (43.6001, 3.82),
        "retour": (43.6003, 3.805),
    }
    found = route(("P", "aller", "Q", "R", "retour", "P"), [there + back + there[:1]], stops)
    start = found.stops[0][1]
    expected = [0, 403, 805, 1610, 2840, found.track.lap]
    assert [d - start for _, d in found.stops] == pytest.approx(expected, abs=40)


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


# Deux voies aux extrémités (stations de croisement), une seule entre 3,81 et 3,83.
def lane(lat):
    return [[lon, 43.6 if 3.81 <= round(lon, 3) <= 3.83 else lat] for lon, _ in LINE]


def pair(reverse=False):
    paths = [lane(43.59998), lane(43.60002)[:: -1 if reverse else 1]]
    return route(("A", "C"), paths), route(("C", "A"), paths)


@pytest.mark.parametrize("reverse", [False, True])  # sens dans lequel la seconde voie est numérisée
def test_single_track_is_found_in_both_directions(reverse):
    east, west = pair(reverse)
    assert (east.path_index, west.path_index) == (0, 1)
    [there], [back] = east.track.singles, west.track.singles
    assert there.ends == back.ends and there.entry != back.entry
    assert there.end - there.start == pytest.approx(1610, abs=5)


def test_branches_running_the_same_way_are_not_a_single_track():
    """Deux branches partagent leur tronc commun dans le même sens : elles s'y suivent."""
    trunk, back = lane(43.59998), lane(43.60002)
    branch = [*trunk[:36], *([lon, 43.599] for lon, _ in LINE[36:])]
    alone = {t[0]: t[2].singles for t in orient([trunk, back]) if t[2].singles}
    found = {t[0]: t[2].singles for t in orient([trunk, back, branch]) if t[2].singles}
    assert found[0] == alone[0] and found[1] == alone[1]
    assert [s.ends for s in found[2]] == [s.ends for s in alone[0]]


def test_opposite_trams_never_meet_on_a_single_track():
    east, west = pair()
    end = NOW + 85
    # Le premier est déjà engagé ; le second arriverait en face de lui au milieu.
    first = foresee(east, (43.6, 3.826, 10, NOW), [("C", NOW + 110, None)])
    second = foresee(west, (43.60002, 3.834, 10, NOW), [("A", NOW + 270, None)])
    alone = second.at(end)
    take_turns([second, first], NOW)
    assert not first.waits and second.waits
    [there], [back] = east.track.singles, west.track.singles
    for t in range(NOW, end):
        engaged = there.start < first.at(t) < there.end, back.start < second.at(t) < back.end
        assert not all(engaged)
        assert second.at(t + 1) >= second.at(t)
    assert back.start < second.at(end) < alone  # il est reparti une fois la voie libre


def test_trams_following_each_other_share_a_single_track():
    east, _ = pair()
    moves = [foresee(east, (43.6, lon, 10, NOW), [("C", NOW + 200, None)]) for lon in (3.808, 3.815)]
    take_turns(moves, NOW)
    assert not any(move.waits for move in moves)


def test_successive_waits_add_up():
    move = foresee(route(("A", "C")), (43.6, 3.80, 10, NOW), [("C", NOW + 300, None)])
    alone = {t: move.at(NOW + t) for t in range(0, 80)}
    move.waits += [(NOW + 20, 10), (NOW + 40, 15)]
    assert move.at(NOW + 29) == alone[20] and move.at(NOW + 54) == alone[30]
    assert move.at(NOW + 70) == alone[45]


def test_bustram_opposite_buses_do_not_wait_on_shared_road():
    """Sur une route commune, deux bus de sens opposés se croisent sans attente mutuelle."""
    paths = [lane(43.59998), lane(43.60002)]
    tracks = orient(paths, single_track=False)
    proj = lambda track, s: track.project(*STOPS[s], motion.MAX_STOP_OFFSET_M)
    east, west = match_route(("A", "C"), tracks, proj), match_route(("C", "A"), tracks, proj)
    assert east.track.singles == () and west.track.singles == ()
    first = foresee(east, (43.6, 3.826, 10, NOW), [("C", NOW + 110, None)])
    second = foresee(west, (43.60002, 3.834, 10, NOW), [("A", NOW + 270, None)])
    take_turns([second, first], NOW)
    assert not first.waits and not second.waits


def test_tram_stays_the_usual_time_at_the_next_stop():
    """Pour un arrêt à venir, la TaM annonce la même heure d'arrivée et de départ."""
    r = route(("A", "B", "C"))
    vehicle = (43.6, 3.815, 10, NOW)
    predictions = [("B", NOW + 40, NOW + 40), ("C", NOW + 200, NOW + 200)]
    result = estimate(r, vehicle, predictions, NOW)
    long = foresee(r, vehicle, predictions, lambda stop_id: 45 if stop_id == "B" else 24)
    stop_b = r.stops[1][1]
    assert at(result, NOW + 60) == pytest.approx(stop_b, abs=1)
    assert at(result, NOW + 75) > stop_b + 10
    assert long.at(NOW + 85) == pytest.approx(stop_b, abs=1)
    assert long.at(NOW + 95) > stop_b + 10


def test_known_departure_wins_over_the_usual_time():
    r = route(("A", "B", "C"))
    vehicle = (43.6, 3.815, 10, NOW)
    move = foresee(r, vehicle, [("B", NOW + 40, NOW + 50), ("C", NOW + 200, NOW + 200)], lambda _: 60)
    assert move.at(NOW + 60) > r.stops[1][1] + 10


def test_tram_rolling_past_the_platform_is_not_held_back():
    r = route(("A", "B", "C"))
    predictions = [("B", NOW, NOW), ("C", NOW + 120, NOW + 120)]
    past = 3.82 + 15 / 80_500
    assert foresee(r, (43.6, past, 5, NOW), predictions).at(NOW + 10) > r.stops[1][1] + 30
    stopped = foresee(r, (43.6, past, 0, NOW), predictions)
    assert stopped.at(NOW + 20) == pytest.approx(stopped.distance, abs=1)


def test_usual_dwells_come_from_the_trams_already_passed():
    network = SimpleNamespace(
        trips={f"T{i}": SimpleNamespace(route=object()) for i in range(4)} | {"bus": SimpleNamespace(route=None)}
    )

    def update(*stops):
        result = pb.TripUpdate()
        for stop_id, arrival, departure in stops:
            stop = result.stop_time_update.add(stop_id=stop_id)
            stop.arrival.time, stop.departure.time = NOW + arrival, NOW + departure
        return result

    updates = {
        f"T{i}": update(
            ("start", -900, -500),  # terminus : jamais compté
            ("B", -300, -300 + seconds),
            ("rare", -200, -100) if i == 0 else ("held", -200 - 300, -200),  # incident : plus de 180 s
            ("next", 30, 30),  # à venir : la durée annoncée est nulle
            ("end", 90, 90),
        )
        for i, seconds in enumerate((27, 37, 47, 170))
    }
    updates["bus"] = updates["unknown"] = update(("B", -300, -299), ("B", -300, -299), ("B", -300, -299))
    dwell_of = usual_dwells(updates, network, NOW)
    assert dwell_of("B") == 42 - APPROACH_S
    for stop_id in ("start", "rare", "held", "next", "elsewhere"):
        assert dwell_of(stop_id) == motion.DEFAULT_DWELL_S
    assert usual_dwells({}, network, NOW)("B") == motion.DEFAULT_DWELL_S
