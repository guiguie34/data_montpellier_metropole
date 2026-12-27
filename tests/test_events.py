import asyncio
import json
from datetime import date, datetime

import httpx
import pytest

from backend import events as ev
from backend import jobs
from backend.ridership import PARIS

HALLS = [
    ev.Venue("Zénith Sud", 43.6128, 3.9309, 6000),
    ev.Venue("opéra Berlioz", 43.6136, 3.8822, 2000, ("Le Corum",)),
    ev.Venue("stade Yves-du-Manoir", 43.5929, 3.8481, 12697, ("Septeo Stadium", "GGL Stadium")),
    ev.Venue("théâtre Jean-Vilar", 43.6281, 3.8168, 400),
]
STATIONS = [("corum", 43.6142, 3.8818), ("ovalie", 43.5925, 3.8500), ("placedefrance", 43.6050, 3.9200)]


def at(hour, minute=0, day=12):
    return datetime(2027, 1, day, hour, minute, tzinfo=PARIS).timestamp()


def test_venues_are_recognised_whatever_the_spelling():
    assert ev.find_venue("ZENITH SUD", HALLS).name == "Zénith Sud"
    assert ev.find_venue("Le Corum", HALLS).name == "opéra Berlioz"
    assert ev.find_venue("Opéra Berlioz - Le Corum", HALLS).name == "opéra Berlioz"
    assert ev.find_venue("GGL Stadium", HALLS).name == "stade Yves-du-Manoir"
    assert ev.find_venue("Théâtre de l'Étoile", HALLS) is None
    assert ev.find_venue("Centre-ville de Montpellier", HALLS) is None


def test_unknown_capacity_comes_from_the_building():
    venues = [ev.Venue("A", 0, 0, 1000), ev.Venue("B", 0, 0), ev.Venue("C", 0, 0)]
    sized = ev.size_venues(venues, {"A": 2000, "B": 500, "C": 0})
    assert [v.capacity for v in sized] == [1000, 250, None]


def test_footprint_is_in_square_meters():
    side = 100 / 111_200
    ring = [[3.88, 43.6], [3.88, 43.6 + side], [3.88 + side / 0.7242, 43.6 + side], [3.88 + side / 0.7242, 43.6]]
    shape = {"features": [{"geometry": {"type": "MultiPolygon", "coordinates": [[[*ring, ring[0]]]]}}]}
    assert ev.parse_footprint(json.dumps(shape).encode()) == pytest.approx(10_000, rel=0.01)


def test_fewer_people_take_the_tram_when_the_stop_is_far():
    near, close_share = ev.reach(43.6136, 3.8822, STATIONS)
    far, far_share = ev.reach(43.6128, 3.9309, STATIONS)
    assert (near, far) == (("corum",), ("placedefrance",))
    assert close_share > 2 * far_share > 0
    assert ev.reach(43.70, 3.88, STATIONS) == ((), 0.0)


def test_agenda_keeps_shows_and_merges_duplicates():
    def record(title, place, begin, end):
        timing = {"begin": f"2027-01-12T{begin}:00+01:00", "end": f"2027-01-12T{end}:00+01:00"}
        return {"title_fr": title, "location_name": place, "timings": json.dumps([timing])}

    content = json.dumps({"results": [
        record("Concert", "ZENITH SUD", "20:00", "22:00"),
        record("CONCERT !", "Le Zénith Sud", "20:30", "22:30"),
        record("Don du sang", "Le Corum", "14:00", "18:00"),
        record("Longue journée", "Le Corum", "09:00", "18:00"),
        record("Lecture", "Médiathèque", "18:00", "19:00"),
        record("Sans horaire", None, "18:00", "19:00"),
    ]}).encode()
    events = ev.merge_events(ev.parse_agenda(content, HALLS, STATIONS, at(12)))
    assert [(e.title, e.venue) for e in events] == [("Concert", "Zénith Sud")]


COLUMNS = ("Nom_du_POI", "Categories_de_POI", "Latitude", "Longitude", "Adresse_postale",
           "Code_postal_et_commune", "Periodes_regroupees", "Description")


def tourism(*rows):
    quote = lambda v: '"' + v.replace('"', '""') + '"'  # noqa: E731
    return [",".join(COLUMNS), *(",".join(map(quote, row)) for row in rows)]


def test_fairs_open_on_their_days_only():
    market = ("MARCHÉ DE NOËL DE MONTPELLIER", "schema.org/Event", "43.6137", "3.8820", "RUE FOCH", "34000#Montpellier",
              "2027-01-12<->2027-01-12|2027-01-14<->2027-01-16", "Découvrez les 90 chalets, de 11h à 20h30.")
    far = (*market[:2], "48.85", "2.35", *market[4:])
    small = (*market[:7], "Un concert de Noël pour tous.")
    [record] = ev.parse_tourism(tourism(market, far, small))
    assert (record["stands"], record["hours"]) == (90, (11, 20.5))
    first, second = ev.fairs([record], STATIONS, date(2027, 1, 12))  # fermé le 13
    assert (first.title, first.start, first.end) == ("Marché de Noël de Montpellier", at(11), at(20, 30))
    assert second.start == at(11, day=14)
    assert first.lasting and first.stops == ("corum",)
    [friday, saturday] = ev.fairs([record], STATIONS, date(2027, 1, 15), days=2)
    assert saturday.crowd == pytest.approx(friday.crowd * ev.WEEKEND)


def test_matches_at_home_use_the_known_ground():
    def match(home):
        return {"idEvent": "1", "idVenue": "2", "idHomeTeam": home, "strTimestamp": "2027-01-12T15:00:00", "strHomeTeam": "Montpellier",
                "strAwayTeam": "Bayonne", "strSport": "Rugby"}

    [home] = ev.parse_matches(json.dumps({"events": [match("7"), match("8")]}).encode(), "7")
    ground = ev.parse_ground(json.dumps({"venues": [{
        "strVenue": "Stade Yves-du-Manoir", "strVenueAlternate": "GGL Stadium, Altrad Stadium",
        "intCapacity": "14700", "strMap": "43.593056, 3.849722"}]}).encode())
    event = ev.match_event(home, ground, HALLS, STATIONS)
    assert (event.title, event.start, event.stops) == ("Rugby : Montpellier - Bayonne", at(16), ("ovalie",))
    assert event.crowd < 14700 * ev.FILLING * ev.TRAM_SHARE
    assert ev.parse_matches(b'{"events": null}', "7") == []


def test_matches_wait_when_the_source_asks_for_a_pause():
    """Un 429 fait patienter le temps demandé puis reprend, sans refaire les demandes déjà servies."""
    asked, sleeps = [], []

    def answer(request):
        asked.append(str(request.url))
        if len(asked) == 2:
            return httpx.Response(429, headers={"Retry-After": "58"})
        return httpx.Response(200, json={"teams": None})

    async def sleep(seconds):
        sleeps.append(seconds)

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as client:
            return await jobs.fetch_matches(client, sleep=sleep)

    assert asyncio.run(run()) == []
    assert len(asked) == len(ev.CLUBS) + 1 and asked[1] == asked[2]
    assert [s for s in sleeps if s != jobs.SPORT_PAUSE_S] == [59]


def test_matches_give_up_when_the_source_keeps_refusing():
    sleeps = []

    async def sleep(seconds):
        sleeps.append(seconds)

    async def run():
        refuse = httpx.MockTransport(lambda request: httpx.Response(429))
        async with httpx.AsyncClient(transport=refuse) as client:
            await jobs.fetch_matches(client, sleep=sleep)

    with pytest.raises(httpx.HTTPStatusError):
        asyncio.run(run())
    assert sleeps == [jobs.SPORT_PAUSE_S] + [jobs.SPORT_WAIT_S + 1] * jobs.SPORT_WAITS
