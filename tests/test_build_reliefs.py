"""Relevé des façades en relief : lecture, et cohérence de chaque façade."""

import json

from tools.build_reliefs import OUT, SURVEY, read


def test_a_front_is_read_line_by_line():
    front, = read("= essai 0 0 6 8 40 52.5 #ccbbaa\nf 4 6.5 1.2 2,5 vB:0.5-9\nn 3.8\nq\nr S 1 3 2.9 #222222; D 5 6 3 #333333\n")
    assert front["way"] == [0.6, 0.8] and front["long"] == 10 and front["top"] == 12.5
    assert front["floors"] == [{"low": 4, "high": 6.5, "wide": 1.2, "at": [2, 5], "with": "v", "balcony": [0.5, 9]}]
    assert front["balustrade"] and [shop[0] for shop in front["shops"]] == ["S", "D"]


def test_openings_fit_in_their_wall():
    for front in read(SURVEY.read_text()):
        for floor in front["floors"]:
            assert floor["high"] <= front["top"], front["name"]
            assert floor["at"] == sorted(floor["at"]), front["name"]
            for x in floor["at"]:
                assert x > floor["wide"] / 2 - 0.2 and x < front["long"] - floor["wide"] / 2 + 0.2, (front["name"], x)
        for _, x0, x1, high, _ in front["shops"]:
            assert -0.1 <= x0 < x1 <= front["long"] + 0.1 and high < front["top"], front["name"]


def test_the_page_gets_the_current_survey():
    assert json.loads(OUT.read_text()) == read(SURVEY.read_text())
