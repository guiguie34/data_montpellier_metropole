from datetime import date
from types import SimpleNamespace as Obj

import pytest

from backend.motion import Route, Track
from backend.relief import relief
from backend.ridership import Ridership

TRACK = Track([[3.80, 43.6], [3.81, 43.6], [3.82, 43.6]])
STOPS = [("a", 0.0), ("b", TRACK.length / 2), ("c", TRACK.length)]
NETWORK = Obj(
    trips={"t": Obj(line_id="1", route=Route(0, False, TRACK, STOPS))},
    stop_names={"a": "A", "b": "B", "c": "C"},
    stations={k: Obj(name=k.upper(), lat=43.6, lon=3.8) for k in "abc"},
)


def purposes(morning):
    return [[0, morning, *[0] * 8], *[[0] * 10] * 3]


def test_sections_add_up_the_trips_that_cross_them():
    trips = {"1": [["a", "c", purposes(100)], ["b", "c", purposes(100)]]}
    result = relief(NETWORK, Ridership({"school_holidays": [], "trips": trips}), date(2027, 1, 12))
    flows = {(s["from"], s["to"]): s["lines"]["1"] for s in result["sections"]}
    assert flows["A", "B"][1] == 50 and flows["B", "C"][1] == 100
    assert flows["B", "C"][5] == 0
    activity = {s["name"]: s["lines"]["1"][1] for s in result["stops"]}
    assert activity == {"A": 50, "B": 50, "C": 100}
    first = next(s for s in result["sections"] if s["from"] == "A")["path"]
    assert first[0] == [3.80, 43.6] and first[-1] == pytest.approx([3.81, 43.6], abs=1e-5)


def test_relief_handles_bustram_with_or_without_ridership():
    net = Obj(
        trips={
            "t1": Obj(line_id="1", route=Route(0, False, TRACK, STOPS)),
            "tA": Obj(line_id="A", route=Route(0, False, TRACK, STOPS)),
        },
        stop_names={"a": "A", "b": "B", "c": "C"},
        stations={k: Obj(name=k.upper(), lat=43.6, lon=3.8) for k in "abc"},
    )
    # Sans demande pour A : aucun plantage, tronçons présents à 0.
    empty_a = relief(
        net,
        Ridership({"school_holidays": [], "trips": {"1": [["a", "c", purposes(100)]]}}),
        date(2027, 1, 12),
    )
    assert all(s["lines"]["A"] == [0.0] * 10 for s in empty_a["sections"])

    # Avec demande minimale pour A : flux et activité calculés comme pour un tram.
    with_a = relief(
        net,
        Ridership({"school_holidays": [], "trips": {"A": [["a", "c", purposes(100)]]}}),
        date(2027, 1, 12),
    )
    assert all(s["lines"]["A"][1] == 100.0 for s in with_a["sections"])
    assert {s["name"]: s["lines"]["A"][1] for s in with_a["stops"]} == {"A": 100.0, "C": 100.0}
