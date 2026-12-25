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
