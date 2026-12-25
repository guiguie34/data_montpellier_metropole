from datetime import date, datetime

from backend import ridership
from backend.ridership import PARIS, Demand, Ridership, load_ridership, public_holidays, service_time

HOLIDAYS = [["2027-02-06", "2027-02-22"]]


def at(*args):
    return datetime(*args, tzinfo=PARIS).timestamp()


def test_calendar():
    r = Ridership({"school_holidays": HOLIDAYS, "trips": {}})
    assert r.day_factors(date(2027, 1, 12)) == (1, 1, 1, 1)
    assert r.day_factors(date(2027, 2, 9))[1] == ridership.STUDY_ON_HOLIDAY
    assert r.day_factors(date(2027, 1, 17)) == (ridership.SUNDAY, 0, ridership.SUNDAY, ridership.SUNDAY)
    assert {date(2027, 3, 29), date(2027, 5, 6), date(2027, 7, 14)} <= public_holidays(2027)


def test_demand_follows_time_band_and_stops_at_night():
    counts = [0, 0, 0, 0, 0, 0, 0, 900, 0, 0]  # 900 voyageurs de 17 h à 18 h 30
    demand = Demand(Ridership({"school_holidays": [], "trips": {"1": [["a", "b", [counts]]]}}))
    evening = at(2027, 1, 12, 17, 30)
    assert demand.prepare(evening)
    assert round(sum(demand.between("1", "a", "b", evening, evening + 600))) == 100
    assert sum(demand.between("1", "b", "a", evening, evening + 600)) == 0
    assert not demand.prepare(at(2027, 1, 12, 3, 0))


def test_midnight_belongs_to_the_evening():
    day, hour = service_time(at(2027, 1, 13, 0, 15))
    assert (day, hour) == (date(2027, 1, 12), 24.25)


def test_shipped_data():
    trips = load_ridership().trips
    assert set(trips) == {"1", "2", "3", "4", "5"}
    assert all(
        len(counts) == len(ridership.PURPOSES) and {len(row) for row in counts} == {10}
        for line in trips.values()
        for *_, counts in line
    )


def test_day_kind():
    r = ridership.load_ridership()
    kinds = {date(2027, 1, 12): None, date(2027, 1, 16): "Samedi", date(2027, 1, 17): "Dimanche",
             date(2026, 12, 23): "Vacances scolaires", date(2026, 12, 25): "Jour férié"}
    assert {day: r.day_name(day) for day in kinds} == kinds


def test_season_is_learned_and_moves_shopping_most():
    r = load_ridership()
    work, study, shopping, _ = r.season_factors(date(2026, 12, 14))
    assert study == 1 and shopping > work > 0.9
    assert r.season_factors(date(2026, 12, 31))[2] < 0.85
    # Avant Noël, les achats montent même pendant les vacances, quand les bureaux se vident.
    eve = date(2026, 12, 23)
    assert r.season_factors(eve)[2] * r.day_factors(eve)[2] > 1.1 > 1 > r.season_factors(eve)[0]
    saturday = r.day_factors(date(2027, 1, 16))
    assert saturday[2] > saturday[0]  # le samedi, les achats résistent mieux que le travail
    assert all(0.25 < x < 1.5 for values in r.season["dates"].values() for x in values)


def test_shopping_season_reaches_the_platforms():
    day = [900] * 10
    trips = {"1": [["a", "b", [[0] * 10, [0] * 10, day, [0] * 10]]]}
    season = {"kinds": {"week": [1, 1]}, "dates": {"01-12": [1, 1.2]}}
    demand = Demand(Ridership({"school_holidays": [], "trips": trips}, season))
    evening = at(2027, 1, 12, 17, 30)
    demand.prepare(evening)
    parts = dict(zip(ridership.CAUSES, demand.between("1", "a", "b", evening, evening + 600)))
    assert round(parts["shopping"]) == 120 and parts["day"] == 0


def test_leisure_follows_shopping_rather_than_work_in_the_holidays():
    r = load_ridership()
    work, _, shopping, other = (a * b for a, b in zip(
        r.day_factors(date(2026, 12, 23)), r.season_factors(date(2026, 12, 23))))
    assert work < 0.9 < 1 < other < shopping
