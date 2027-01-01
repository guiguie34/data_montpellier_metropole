"""Pages des arrêts et des lignes : contenu, adresses, erreurs."""

import asyncio
import copy
import json
import re

import httpx
import pytest

from backend import db, main, pages


def line(name, **more):
    return {"id": name, "name": name, "longName": f"Ligne {name}", "mode": "tram", "vehicle": "tram",
            "color": "#005CA9", "textColor": "#FFFFFF", **more}  # fmt: skip


NAMES = ["Départ", "L'Œuf <b>", "Fourche", "Nord", "Sud", "Bus seul"]
NETWORK = {
    "lines": [line("1"), line("A", vehicle="bustram"), line("10", mode="bus")],
    "stops": [
        {"id": f"s{i}", "name": name, "lines": ["10"] if i == 5 else ["1", "10"] + (["A"] if i == 2 else [])}
        for i, name in enumerate(NAMES)
    ]
    + [{"id": "s6", "name": "Départ", "lines": ["10"]}],
}
TIMETABLE = {
    "date": "2027-01-02",
    "stations": [{"name": n} for n in [*NAMES, "Départ"]],
    "patterns": [
        {"line": "1", "stops": [0, 1, 2, 3]},
        {"line": "1", "stops": [3, 2, 1, 0]},
        {"line": "1", "stops": [4, 2, 1, 0]},
        {"line": "1", "stops": [0, 1, 2, 4]},
        {"line": "10", "stops": [0, 5, 6]},
    ],
    "trips": [[0, 600, 2, 3, 4], [0, 700, 2, 3, 4], [0, 1500, 1, 1, 1], [1, 610, 4, 3, 2], [2, 620, 5, 3, 2],
              [3, 650, 2, 3, 5], [4, 605, 9, 1]],
}  # fmt: skip
SCHEDULE = {
    "date": "2027-01-02",
    "stations": {
        "s0": [["1", "s1", [[600, "s3"], [650, "s4"], [700, "s3"], [1500, "s3"]], None]],
        "s1": [["1", "s2", [[602, "s3"]], "A"]],
    },
}


@pytest.fixture
def site():
    return pages.build_site(NETWORK, TIMETABLE, SCHEDULE)


def test_slug():
    assert pages.slug("Place de l'Europe") == "place-de-l-europe"
    assert pages.slug("Moularès (Hôtel de Ville)") == "moulares-hotel-de-ville"
    assert pages.slug("L’Œuf - Château d'Ô") == "l-oeuf-chateau-d-o"


def test_every_line_and_stop_has_a_page_and_trams_come_first(site):
    assert list(site.line_slugs) == ["1", "a", "10"]
    assert len(site.stops) == 7 and site.stops["fourche"]["lines"] == ["1", "A", "10"]
    # Deux arrêts « Départ » : celui du tram garde l'adresse simple.
    assert site.stops["depart"]["id"] == "s0" and site.stops["depart-s6"]["id"] == "s6"
    assert "https://tramontpel.fr/arret/l-oeuf-b/" in pages.addresses(site)


def test_stop_page_tells_the_day_and_escapes_names(site):
    html = pages.stop_page(site, "depart")
    assert "5 départs prévus ce samedi 2 janvier, de 10:00 à 01:00." in html
    assert "<td>Nord ou Sud</td><td>10:00</td><td>01:00</td><td>180 min</td>" in html
    assert 'href="/ligne/1/"' in html and "Ponctualité à cet arrêt" not in html
    assert "horaires du tram et du bus" in html
    assert "<td>Départ</td><td>10:05</td><td>10:05</td><td>–</td>" in html  # le bus, lu dans les horaires
    assert "ponctualité mesurée" not in pages.stop_page(site, "bus-seul").split("<body>")[0]
    other = pages.stop_page(site, "l-oeuf-b")
    assert "<b>" not in other and "L&#x27;Œuf &lt;b&gt;" in other and "(sens A)" in other
    assert "Aucun départ prévu" in pages.stop_page(site, "nord")


def test_stop_page_punctuality_needs_enough_measures(site):
    def measured(count):
        departure = [600, count, 0, 60, 0, 200, [60] * (count - 10) + [400] * 10, [0]]
        rare = [610, 1, 0]
        return {"dates": ["2026-12-28", "2027-01-02"],
                "types": {"week": [{"line": "1", "departures": [departure, rare]}]}}  # fmt: skip

    html = pages.stop_page(site, "depart", measured(40))
    assert "<b>75 %</b><small>1 min de retard d’habitude</small>" in html
    assert "Mesurés du 28 décembre 2026 au 2 janvier 2027" in html
    assert "Ponctualité à cet arrêt" not in pages.stop_page(site, "depart", measured(20))


def test_usual_delay():
    assert pages.usual_delay(12) == "à l’heure d’habitude"
    assert pages.usual_delay(89) == "1 min 29 s de retard d’habitude"
    assert pages.usual_delay(-60) == "1 min d’avance d’habitude"


def test_line_page_shows_both_ways_and_the_branch(site):
    html = pages.line_page(site, "1")
    assert "Entre Départ et Nord, environ 9 minutes de bout en bout. 5 arrêts desservis" in html
    forward, back = re.findall(r"<tr><td>(Vers .*?)</tr>", html)
    assert forward.startswith("Vers Nord ou Sud") and forward.endswith("<td>4</td>")
    assert back.startswith("Vers Départ") and back.endswith("<td>2</td>")
    branch = html.split("Autre branche, vers Sud")[1]
    assert re.findall(r'/arret/([^/]+)/">[^<]+</a>.*?<em>(\d+) min', branch) == [("fourche", "0"), ("sud", "5")]


def test_line_page_without_service(site):
    html = pages.line_page(site, "a")
    assert "aucun départ prévu" in html and "/arret/fourche/" in html


def client_for(monkeypatch, documents):
    async def load(pool, name):
        body = documents.get(name)
        return None if body is None else (json.dumps(body).encode(), None)

    async def no_delays(pool, station):
        raise OSError("base en panne")

    monkeypatch.setattr(db, "load_document", load)
    monkeypatch.setattr(db, "load_typical_delays", no_delays)
    app = main.create_app(pool=object(), redis=object())
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


def test_routes(monkeypatch):
    async def scenario():
        documents = {"network": NETWORK, "timetable": TIMETABLE, "tram_schedule": SCHEDULE}
        async with client_for(monkeypatch, documents) as client:
            page = await client.get("/arret/depart/")
            assert page.status_code == 200 and page.headers["content-type"].startswith("text/html")
            assert page.headers["cache-control"] == "no-cache"
            again = await client.get("/arret/depart/", headers={"If-None-Match": page.headers["etag"]})
            assert again.status_code == 304
            assert (await client.head("/ligne/a/")).status_code == 200
            moved = await client.get("/arret/depart")
            assert moved.status_code == 308 and moved.headers["location"] == "/arret/depart/"
            assert (await client.get("/arret/s6/")).headers["location"] == "/arret/depart-s6/"
            assert (await client.get("/ligne/A/")).headers["location"] == "/ligne/a/"
            for path in ("/arret/nulle-part/", "/ligne/99/"):
                lost = await client.get(path)
                assert lost.status_code == 404 and "noindex" in lost.text and "canonical" not in lost.text
            sitemap = (await client.get("/sitemap.xml")).text
            assert sitemap.count("<loc>") == 7 + 3 + 7 and sitemap.rstrip().endswith("</urlset>")

    asyncio.run(scenario())


def test_without_data_the_fixed_pages_stay_listed(monkeypatch):
    async def scenario():
        for documents in ({}, {"network": NETWORK, "timetable": TIMETABLE, "tram_schedule": {"date": "?"}}):
            async with client_for(monkeypatch, documents) as client:
                assert (await client.get("/arret/depart/")).status_code == 503
                sitemap = await client.get("/sitemap.xml")
                assert sitemap.status_code == 200 and sitemap.text.count("<loc>") == 7

    asyncio.run(scenario())


def test_unknown_station_in_a_trip_is_ignored():
    network = copy.deepcopy(NETWORK)
    network["stops"] = [s for s in network["stops"] if s["id"] != "s4"]
    site = pages.build_site(network, TIMETABLE, SCHEDULE)
    assert "Sud" not in pages.line_page(site, "1")


def test_bus_line_page(site):
    html = pages.line_page(site, "10")
    assert "Bus ligne 10 de Montpellier" in html and "Entre Départ et Départ, environ 10 minutes" in html


def test_same_terminus_by_two_streets_is_one_row(site):
    site.schedule["s3"] = [["1", "s1", [[600, "s4"]], None], ["1", "s2", [[660, "s4"]], None]]
    html = pages.stop_page(site, "nord")
    assert html.count("<td>Sud</td>") == 1 and "<td>10:00</td><td>11:00</td><td>270 min</td>" in html


def test_a_route_that_leaves_twice_gives_two_short_parts():
    main = (["a", "b", "c", "d", "e"], [[600, 601, 602, 603, 604]])
    other = (["a", "x", "b", "c", "y", "d", "e"], [[600, 601, 602, 603, 604, 605, 606]])
    assert [p[0] for p in pages.parts([main, other], main)[1:]] == [["a", "x", "b"], ["c", "y", "d"]]
