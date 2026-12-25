"""Quais de tram : tracé le long des voies et relevé publié."""

import json
import math

import numpy as np
import pytest

from tools import build_stations
from tools.build_stations import OUT, Tracks, resample


@pytest.fixture(scope="module")
def platforms():
    return json.loads(OUT.read_text())


def test_resample_keeps_the_ends():
    line = resample(np.array([[0.0, 0.0], [31.0, 0.0]]))
    assert np.allclose(line[0], [0, 0]) and np.allclose(line[-1], [31, 0])
    assert np.hypot(*np.diff(line, axis=0).T).max() <= build_stations.STEP * 1.5


def test_every_platform_has_two_matching_edges(platforms):
    assert len(platforms) > 150
    for platform in platforms:
        assert platform["lines"], platform["name"]
        assert len(platform["inner"]) == len(platform["outer"]) >= 2
        length = sum(math.dist(a, b) for a, b in zip(platform["inner"], platform["inner"][1:]))
        assert 15 < length < 115


def test_a_shelter_belongs_to_one_platform(platforms):
    places = [tuple(shelter[:2]) for platform in platforms for shelter in platform["shelters"]]
    assert len(places) == len(set(places))
