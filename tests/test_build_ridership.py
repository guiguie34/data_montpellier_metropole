import io
import json
import zipfile

import pytest

np = pytest.importorskip("numpy")  # groupe « ridership », inutile à l'application

from tools import build_ridership as build  # noqa: E402

HEADER = "trancheeffectifsetablissement;activiteprincipaleetablissement;geolocetablissement\n"


def test_jobs_come_from_the_size_band_and_head_offices_are_capped():
    rows = (
        "10 à 19 salariés;62.01Z;43.61, 3.88\n"
        "1 ou 2 salariés;85.42Z;43.62, 3.87\n"
        "5 000 à 9 999 salariés;84.11Z;43.60, 3.89\n"
        "3 à 5 salariés;47.11Z;\n"  # sans position
    )
    groups = build.read_jobs((HEADER + rows).encode("utf-8-sig"))
    assert [round(jobs, 1) for *_, jobs in groups["emplois"]] == [13.8, 1.4, build.MAX_JOBS]
    assert groups["enseignement"] == [(43.62, 3.87, pytest.approx(2**0.5))]


def test_growth_applies_to_the_home_end_and_is_damped():
    places = {"new": (43.60, 3.88), "old": (43.65, 3.88), "empty": (43.55, 3.88)}
    points = np.array([build.lambert93(*place) for place in places.values()])
    before = points, np.array([1000, 1000, 3])
    after = points, np.array([2000, 1000, 120])
    survey = [
        ("1", "new", "old", 0, 10, "travail", False),  # aller : domicile à « new »
        ("1", "new", "old", 0, 10, "travail", True),  # retour : domicile à « old »
        ("1", "empty", "unknown", 0, 10, "travail", False),
    ]
    out, back, empty = (trip[4] for trip in build.grow(survey, places, before, after))
    assert out == pytest.approx(10 * 2500 / 1500, rel=0.01)
    assert back == pytest.approx(10)
    assert empty < 13  # ×40 sans amortissement


def test_the_survey_weighs_less_with_few_answers_and_never_dominates():
    assert build.survey_share(0) == 0
    assert build.survey_share(build.FEW_ANSWERS) == pytest.approx(build.SURVEY_TRUST / 2)
    assert build.survey_share(1) < build.survey_share(50) < build.SURVEY_TRUST <= 0.5


def test_neighbouring_stops_share_places_according_to_service():
    distances = np.array([[100.0, 5000], [100, 5000], [5000, 0]])
    service = np.array([2.0, 1, 1])
    busy, quiet, alone = build.catchment(distances, np.array([90.0, 10]), service, service)
    assert busy == pytest.approx(4 * quiet)
    assert busy + quiet == pytest.approx(90 * build.weight(np.array(100.0), 300))
    assert alone == pytest.approx(10)


def test_two_names_for_one_stop_do_not_compete():
    places = {"gambetta": (43.6055, 3.8739), "chaptal": (43.6062, 3.8726), "far": (43.62, 3.88)}
    assert list(build.hub_service(places, np.array([2.0, 1, 5]))) == [3, 3, 5]


def test_tram_use_is_higher_in_low_income_districts():
    def square(lat, lon):
        ring = [[lon, lat], [lon + 0.01, lat], [lon + 0.01, lat + 0.01], [lon, lat + 0.01], [lon, lat]]
        return {"type": "Polygon", "coordinates": [ring]}

    corners = {"1": (43.60, 3.80), "2": (43.62, 3.80), "3": (43.64, 3.80), "4": (43.66, 3.80)}
    districts = json.dumps({"features": [
        {"properties": {"iris_code": [code]}, "geometry": square(*corner)}
        for code, corner in corners.items()
    ]}).encode()
    file = io.BytesIO()
    with zipfile.ZipFile(file, "w") as archive:
        archive.writestr("income.csv", "IRIS;DISP_MED21\n1;10000\n2;20000\n3;40000\n4;ns\n")
        archive.writestr("meta_income.csv", "")
    points = np.array([build.lambert93(lat + 0.005, lon + 0.005) for lat, lon in corners.values()])
    assert list(build.tram_use(points, file.getvalue(), districts)) == [2, 1, 0.5, 1]


def test_rebalance_restores_stop_totals_and_keeps_empty_trips_empty():
    trips = np.array([[0.0, 10, 20], [10, 0, 30], [0, 30, 0]])
    totals = np.array([80.0, 60, 100])
    result = trips * build.rebalance(trips, totals)
    assert result.sum(axis=0) + result.sum(axis=1) == pytest.approx(totals, rel=0.01)
    assert result[2, 0] == 0


def test_line_shares_follow_their_population():
    survey = [(line, f"s{line}", "x", 0, 10, "travail", False) for line in "1234"]
    daily = build.daily_totals(survey, {"s2": 1.5})
    assert sum(daily[line] for line in build.TRAMS) == pytest.approx(build.TRAMS_2026)
    assert daily["5"] == build.LINE_5 == 60_000
    assert daily["A"] == build.LINE_A == 5_220
    assert daily["2"] / daily["1"] == pytest.approx(1.5 * 44_700 / 126_800)


def test_reschedule_gives_each_stop_its_own_rush_hour():
    trips, survey = np.zeros((2, 2, 10)), np.zeros((2, 2, 10))
    trips[0, 1] = trips[1, 0] = 10  # même profil plat dans les deux sens
    survey[0, 1, 1] = survey[1, 0, 6] = 50  # en réalité : départ le matin, retour le soir
    answers = np.array([[0, 1e6], [1e6, 0]])
    result = trips * build.reschedule(trips, survey, answers)
    assert result[0, 1].argmax() == 1 and result[1, 0].argmax() == 6
    assert result.sum() == pytest.approx(trips.sum(), rel=0.01)
    assert build.reschedule(trips, survey, answers * 0)[0, 1] == pytest.approx(np.ones(10))


def test_one_day_bridge_is_a_holiday_but_the_summer_marker_is_not():
    def period(description, start, end):
        return {"population": "-", "description": description, "start_date": start, "end_date": end}

    content = json.dumps({"results": [
        period("Pont de l'Ascension", "2027-05-06T22:00:00+00:00", "2027-05-06T22:00:00+00:00"),
        period("Début des Vacances d'Été", "2028-07-03T22:00:00+00:00", "2028-07-03T22:00:00+00:00"),
    ]}).encode()
    assert build.school_holidays(content) == [("2027-05-07", "2027-05-08")]
