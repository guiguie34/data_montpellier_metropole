"""Événements du jour, entièrement tirés de sources publiques : aucun n'est saisi à la main.

- spectacles : OpenAgenda (heures précises) ;
- marchés, foires et salons : DATAtourisme, alimenté chaque jour par les offices de tourisme ;
- matchs : TheSportsDB ;
- lieux : Wikidata (position, capacité) ; à défaut, la capacité est déduite de l'emprise du bâtiment (IGN).

Les nombres ci-dessous sont des hypothèses par défaut, modifiables en base (`clubs` et `settings`).
"""

import csv
import io
import json
import logging
import math
import re
import statistics
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone

from .parameters import DEFAULTS, EventsParams
from .ridership import PARIS

log = logging.getLogger(__name__)

# Erreurs levées par une annonce mal formée : elle est ignorée, sans perdre les autres.
BAD_RECORD = (KeyError, TypeError, ValueError, AttributeError, OverflowError, OSError)

# Bornes de ce qui vient de sources ouvertes à la contribution.
SHOW_DAYS = 7  # au-delà, un spectacle sera relu lors d'un prochain relevé
MATCH_DAYS = 400
MAX_TIMINGS = 50  # séances d'une même annonce sur ces quelques jours
MAX_EVENTS = 500
MAX_CAPACITY = 100_000
MAX_ALIASES = 10
MAX_TITLE = 200
MAX_DESCRIPTION = 20_000

CENTRE = (43.6, 3.88)
RADIUS_KM = 12
CITY = "Montpellier"
CLUBS = DEFAULTS.clubs

AGENDA_URL = (
    "https://public.opendatasoft.com/api/explore/v2.1/catalog/datasets/"
    "evenements-publics-openagenda/records"
)
# Export quotidien de la région ; cette adresse renvoie toujours vers le plus récent.
TOURISM_URL = "https://www.data.gouv.fr/api/1/datasets/r/0c463ef6-c00a-48e2-b50a-d17cfe998b84"
SPORT_URL = "https://www.thesportsdb.com/api/v1/json/123/"  # clé publique de démonstration
WIKIDATA_URL = "https://query.wikidata.org/sparql"
BUILDINGS_URL = "https://data.geopf.fr/wfs/ows"

# --- Hypothèses par défaut (modifiables en base dans `settings`, domaine `events.*`). ---
FILLING = DEFAULTS.events.filling
TRAM_SHARE, TRAM_REACH_M = DEFAULTS.events.tram_share, DEFAULTS.events.tram_reach_m
MAX_WALK_M = DEFAULTS.events.max_walk_m
NEAR_STOP_M = DEFAULTS.events.near_stop_m
VISITORS_PER_STAND = DEFAULTS.events.visitors_per_stand
WEEKEND = DEFAULTS.events.weekend
OPENING = DEFAULTS.events.opening
MATCH_MIN = DEFAULTS.events.match_min
MAX_SHOW_HOURS = DEFAULTS.events.max_show_hours
MIN_CROWD = DEFAULTS.events.min_crowd
# ---

NOT_A_SHOW = re.compile(r"don du sang|exposition|visite|stage|atelier|salon|congr[eè]s", re.I)
STANDS = re.compile(
    r"(\d{2,4})\s+(?:[^\W\d]+\s+){0,2}?"
    r"(?:chalets?|cabanons?|stands?|exposants?|artisans?|producteurs?|cr[ée]ateurs?|brocanteurs?)\b",
    re.I,
)
HOURS = re.compile(r"\bde (\d{1,2})\s*h(?:\s*(\d{2}))?\s*(?:à|-)\s*(\d{1,2})\s*h(?:\s*(\d{2}))?", re.I)
COMMON_WORDS = {"montpellier", "salle", "theatre", "stade", "palais", "sports", "parc", "place", "sud",
                "france", "spectacle", "spectacles", "cinema", "domaine", "centre", "espace", "maison",
                "complexe", "avenue", "etage", "musee", "ville", "grand", "petit", "saint"}


@dataclass(frozen=True)
class Venue:
    name: str
    lat: float
    lon: float
    capacity: float | None = None
    aliases: tuple = ()


@dataclass(frozen=True)
class Event:
    title: str
    venue: str
    stops: tuple  # arrêts de tram où arrive le public
    crowd: float  # voyageurs en tram, à l'aller comme au retour
    start: float
    end: float
    lasting: bool = False  # public étalé sur la journée, et non regroupé au début et à la fin


def clean(text: str | None, limit: int = MAX_TITLE) -> str:
    """Texte sur une ligne, sans caractère de contrôle (que PostgreSQL refuse) et de longueur bornée."""
    text = " ".join((text or "").split())[:limit]
    return "".join(c for c in text if unicodedata.category(c) != "Cc").strip()


def plausible_capacity(value) -> float | None:
    capacity = float(value or 0)
    return capacity if 0 < capacity <= MAX_CAPACITY else None


def meters(lat1, lon1, lat2, lon2) -> float:
    return math.hypot((lat1 - lat2) * 111_200, (lon1 - lon2) * 111_320 * math.cos(math.radians(lat1)))


def plain(text: str) -> str:
    text = unicodedata.normalize("NFD", text.lower().replace("œ", "oe"))
    return " ".join(re.findall(r"[a-z0-9]+", "".join(c for c in text if not unicodedata.combining(c))))


def keywords(text: str) -> set:
    return {w for w in plain(text).split() if len(w) > 3} - COMMON_WORDS


# ---------- Lieux ----------

NEARBY = (
    'SERVICE wikibase:around { ?i wdt:P625 ?xy . bd:serviceParam wikibase:center '
    f'"Point({CENTRE[1]} {CENTRE[0]})"^^geo:wktLiteral ; wikibase:radius "{RADIUS_KM}" . }}'
)
# Lieux de capacité connue, et salles, théâtres, opéras et centres de congrès.
VENUES_QUERY = f"""
SELECT ?i (SAMPLE(?l) AS ?name) (MAX(?c) AS ?capacity) (SAMPLE(?xy) AS ?at)
       (GROUP_CONCAT(DISTINCT ?a; separator="|") AS ?aliases) WHERE {{
  {NEARBY}
  {{ ?i wdt:P1083 [] }} UNION {{
    ?i wdt:P31/wdt:P279* ?root .
    VALUES ?root {{ wd:Q18674739 wd:Q24354 wd:Q153562 wd:Q8719053 wd:Q57660343 wd:Q1378975 }}
  }}
  ?i rdfs:label ?l FILTER(lang(?l) = "fr")
  OPTIONAL {{ ?i wdt:P1083 ?c }}
  OPTIONAL {{ ?i skos:altLabel ?a FILTER(lang(?a) = "fr") }}
}} GROUP BY ?i"""


def parse_venues(content: bytes) -> list:
    venues = []
    for row in json.loads(content)["results"]["bindings"]:
        lon, lat = map(float, re.findall(r"-?[\d.]+", row["at"]["value"]))
        capacity = plausible_capacity(row["capacity"]["value"]) if "capacity" in row else None
        names = row["aliases"]["value"].split("|") if "aliases" in row else ()
        aliases = tuple(filter(None, map(clean, names[:MAX_ALIASES])))
        venues.append(Venue(clean(row["name"]["value"]), lat, lon, capacity, aliases))
    return venues


def footprint_params(venue: Venue) -> dict:
    return {
        "service": "WFS", "version": "2.0.0", "request": "GetFeature", "count": 5,
        "typeNames": "BDTOPO_V3:batiment", "outputFormat": "application/json", "srsName": "EPSG:4326",
        "cql_filter": f"DWITHIN(geometrie,SRID=4326;POINT({venue.lon} {venue.lat}),15,meters)",
    }


def parse_footprint(content: bytes) -> float:
    """Surface au sol, en m², du plus grand bâtiment à cet endroit."""
    largest = 0.0
    for feature in json.loads(content)["features"]:
        shape = feature["geometry"]["coordinates"]
        ring = shape[0][0] if feature["geometry"]["type"] == "MultiPolygon" else shape[0]
        scale = 111_320 * math.cos(math.radians(CENTRE[0]))
        points = [(p[0] * scale, p[1] * 111_200) for p in ring]
        twice = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(points, points[1:] + points[:1]))
        largest = max(largest, abs(twice) / 2)
    return largest


def size_venues(venues: list, areas: dict) -> list:
    """Complète les capacités inconnues d'après la surface, étalonnée sur les lieux connus."""
    ratios = [v.capacity / areas[v.name] for v in venues if v.capacity and areas.get(v.name)]
    ratio = statistics.median(ratios) if ratios else None
    return [
        v if v.capacity or not ratio or not areas.get(v.name)
        else Venue(v.name, v.lat, v.lon, areas[v.name] * ratio, v.aliases)
        for v in venues
    ]


def find_venue(name: str, venues: list) -> Venue | None:
    """Lieu dont le nom partage le plus de mots distinctifs avec celui de l'annonce."""
    wanted, exact = keywords(name), plain(name)
    best, score = None, 0
    for venue in venues:
        for label in (venue.name, *venue.aliases):
            words = keywords(label)
            common = len(words & wanted)
            # Tous les mots du lieu connu, ou tous ceux de l'annonce, doivent se retrouver.
            if plain(label) == exact:
                common += 10
            elif not common or not (words <= wanted or wanted <= words):
                continue
            value = common + (0.5 if venue.capacity else 0)
            if value > score:
                best, score = venue, value
    return best


# ---------- Public ----------


def reach(lat: float, lon: float, stations: list, params: EventsParams | None = None) -> tuple:
    """Arrêts de tram où descend le public, et part de ce public qui vient en tram."""
    p = DEFAULTS.events if params is None else params
    near = sorted((meters(lat, lon, y, x), key) for key, y, x in stations)
    if not near or near[0][0] > p.max_walk_m:
        return (), 0.0
    closest = near[0][0]
    stops = tuple(sorted({key for far, key in near if far <= closest + p.near_stop_m}))
    return stops, p.tram_share * math.exp(-closest / p.tram_reach_m)


def gathering(
    title,
    venue,
    capacity,
    lat,
    lon,
    start,
    end,
    stations,
    params: EventsParams | None = None,
) -> Event | None:
    p = DEFAULTS.events if params is None else params
    stops, share = reach(lat, lon, stations, params=p)
    crowd = (capacity or 0) * p.filling * share
    return Event(title, venue, stops, crowd, start, end) if crowd >= p.min_crowd else None


# ---------- Spectacles ----------


def agenda_params(now: float) -> dict:
    day = datetime.fromtimestamp(now, PARIS).date()
    return {
        "where": f"within_distance(location_coordinates, geom'POINT({CENTRE[1]} {CENTRE[0]})', {RADIUS_KM}km) "
        f"and lastdate_end>=date'{day}' and firstdate_begin<=date'{day + timedelta(2)}'",
        "select": "title_fr,location_name,timings",
        "order_by": "firstdate_begin desc",
        "limit": 100,
    }


def read_show(record: dict) -> tuple:
    """(titre, lieu, [(début, fin)]) d'une annonce ; lève une erreur de `BAD_RECORD` si elle est mal formée."""
    timings = [
        tuple(datetime.fromisoformat(timing[k]).timestamp() for k in ("begin", "end"))
        for timing in json.loads(record["timings"] or "[]")
    ]
    return clean(record["title_fr"]), clean(record["location_name"]), timings


def valid_shows(records: list) -> list:
    """Annonces lisibles ; si aucune ne l'est, le format a changé et la copie précédente vaut mieux."""
    valid = []
    for record in records:
        try:
            read_show(record)
        except BAD_RECORD as error:
            log.warning("Annonce de spectacle illisible ignorée : %r", error)
        else:
            valid.append(record)
    if records and not valid:
        raise ValueError("Aucune annonce de spectacle lisible")
    return valid


def parse_agenda(
    content: bytes,
    venues: list,
    stations: list,
    now: float,
    params: EventsParams | None = None,
) -> list:
    p = DEFAULTS.events if params is None else params
    events = []
    for record in valid_shows(json.loads(content)["results"]):
        title, place, timings = read_show(record)
        venue = find_venue(place, venues)
        if venue is None or NOT_A_SHOW.search(title):
            continue
        soon = [
            (start, end)
            for start, end in timings
            if now - 86400 <= end and start <= now + SHOW_DAYS * 86400 and 0 < end - start <= p.max_show_hours * 3600
        ]
        for start, end in soon[:MAX_TIMINGS]:
            events.append(
                gathering(title, venue.name, venue.capacity, venue.lat, venue.lon, start, end, stations, params=p)
            )
    return [e for e in events if e]


# ---------- Marchés, foires, salons ----------


def opening(description: str, default: tuple | None = OPENING) -> tuple | None:
    """Heures données dans le texte s'il n'y en a qu'une plage, sinon `default`."""
    found = {tuple(int(v or 0) for v in m) for m in HOURS.findall(description)}
    if len(found) == 1:
        h1, m1, h2, m2 = found.pop()
        if 0 <= h1 < h2 <= 23 and m1 < 60 and m2 < 60:
            return h1 + m1 / 60, h2 + m2 / 60
    return default


def _day_hour_timestamp(day: date, hour: float) -> float:
    total_min = round(hour * 60)
    h, m = divmod(total_min, 60)
    if h >= 24:
        return datetime.combine(day + timedelta(days=1), time(0, 0), PARIS).timestamp()
    return datetime.combine(day, time(h, m), PARIS).timestamp()


def parse_tourism(lines) -> list:
    """Événements dont le texte annonce un nombre de stands : le seul indice publié de leur taille."""
    csv.field_size_limit(10**8)
    found = []
    rows = csv.DictReader(lines)
    missing = TOURISM_COLUMNS - set(rows.fieldnames or ())
    if missing:
        raise ValueError(f"Colonnes absentes du fichier DATAtourisme : {', '.join(sorted(missing))}")
    for row in rows:
        try:
            record = tourism_record(row)
        except BAD_RECORD as error:
            log.warning("Ligne DATAtourisme illisible ignorée : %r", error)
            continue
        if record:
            found.append(record)
    return found


TOURISM_COLUMNS = {
    "Nom_du_POI", "Categories_de_POI", "Latitude", "Longitude", "Adresse_postale",
    "Code_postal_et_commune", "Periodes_regroupees", "Description",
}


def tourism_record(row: dict) -> dict | None:
    if "Event" not in row["Categories_de_POI"] or not row["Periodes_regroupees"]:
        return None
    description = clean(row["Description"], MAX_DESCRIPTION)
    stands = STANDS.search(description)
    if not stands:
        return None
    lat, lon = float(row["Latitude"] or 0), float(row["Longitude"] or 0)
    if not meters(*CENTRE, lat, lon) <= RADIUS_KM * 1000:
        return None
    periods = [p.split("<->") for p in row["Periodes_regroupees"].split("|")]
    return {
        "title": clean(row["Nom_du_POI"]).strip(' "'),
        "place": clean(row["Adresse_postale"] or row["Code_postal_et_commune"].split("#")[-1]),
        "lat": lat, "lon": lon, "stands": int(stands[1]), "hours": opening(description, default=None),
        "periods": [p for p in periods if len(p) == 2],
    }


def fairs(
    records: list,
    stations: list,
    first: date,
    days: int = 3,
    params: EventsParams | None = None,
) -> list:
    """Une occurrence par jour d'ouverture ; les jours de fermeture sont absents de la source."""
    p = DEFAULTS.events if params is None else params
    events = []
    week = 5 + 2 * p.weekend
    for record in records:
        stops, share = reach(record["lat"], record["lon"], stations, params=p)
        hours = record["hours"] or p.opening
        for day in (first + timedelta(n) for n in range(days)):
            if not any(p[0] <= day.isoformat() <= p[1] for p in record["periods"] if len(p) == 2):
                continue
            weight = 7 / week * (p.weekend if day.weekday() >= 5 else 1)
            crowd = record["stands"] * p.visitors_per_stand * weight * share
            start, end = (_day_hour_timestamp(day, h) for h in hours)
            if crowd >= p.min_crowd:
                events.append(Event(tidy(record["title"]), tidy(record["place"]), stops, crowd, start, end, True))
    return events


def tidy(text: str) -> str:
    """« MARCHÉ DE NOËL DE MONTPELLIER » -> « Marché de Noël de Montpellier »."""
    if not text.isupper():
        return text
    names = {CITY.lower(): CITY, "noël": "Noël"}
    words = text.lower().split(" ")
    return " ".join(names.get(w, w.capitalize() if i == 0 else w) for i, w in enumerate(words))


# ---------- Matchs ----------


def parse_teams(content: bytes) -> list:
    """Identifiants des clubs trouvés."""
    return [t["idTeam"] for t in json.loads(content)["teams"] or []]


def parse_matches(content: bytes, team: str) -> list:
    """Prochains matchs à domicile."""
    return [
        {k: m[k] for k in MATCH_FIELDS}
        for m in json.loads(content)["events"] or []
        if m["idHomeTeam"] == team and m["strTimestamp"]
    ]


def kickoff(match: dict) -> float:
    return datetime.fromisoformat(match["strTimestamp"]).replace(tzinfo=timezone.utc).timestamp()


def expected(match: dict, now: float) -> bool:
    """Match à venir, ou du jour : la source l'oublie dès qu'il commence, mais son public repartira."""
    try:
        return now - 12 * 3600 < kickoff(match) < now + MATCH_DAYS * 86400
    except BAD_RECORD:
        return False


def parse_ground(content: bytes) -> Venue | None:
    """Stade : nom, position (« 43.593, 3.849 » ou degrés, minutes, secondes) et capacité."""
    ground = (json.loads(content)["venues"] or [None])[0]
    if ground is None or not clean(ground.get("strVenue")):
        return None
    lat = lon = 0.0
    parts = [float(p) for p in re.findall(r"\d+(?:\.\d+)?", ground.get("strMap") or "")]
    if len(parts) == 2:
        lat, lon = parts
    elif len(parts) == 6:
        lat, lon = (d + m / 60 + s / 3600 for d, m, s in (parts[:3], parts[3:]))
    names = (ground.get("strVenueAlternate") or "").split(",")[:MAX_ALIASES]
    aliases = tuple(filter(None, map(clean, names)))
    return Venue(clean(ground["strVenue"]), lat, lon, plausible_capacity(ground["intCapacity"]), aliases)


MATCH_FIELDS = ("idEvent", "idVenue", "strTimestamp", "strHomeTeam", "strAwayTeam", "strSport")
SPORTS = {"Soccer": "Football", "Rugby": "Rugby", "Handball": "Handball", "Volleyball": "Volley"}


def match_event(
    match: dict,
    ground: Venue,
    venues: list,
    stations: list,
    params: EventsParams | None = None,
) -> Event | None:
    p = DEFAULTS.events if params is None else params
    known = next((v for name in (ground.name, *ground.aliases) if (v := find_venue(name, venues))), ground)
    lat, lon = (known.lat, known.lon) if known.lat else (ground.lat, ground.lon)
    start = kickoff(match)
    sport = SPORTS.get(match["strSport"], match["strSport"])
    title = clean(f"{sport} : {match['strHomeTeam']} - {match['strAwayTeam']}")
    capacity = ground.capacity or known.capacity
    return gathering(title, known.name, capacity, lat, lon, start, start + p.match_min * 60, stations, params=p)


# ---------- Ensemble ----------


def merge_events(*sources: list) -> list:
    """Un même spectacle est souvent annoncé par plusieurs agendas : le premier l'emporte."""
    kept = defaultdict(list)  # par lieu : on ne compare un événement qu'à ceux du même endroit
    for event in (e for source in sources for e in source):
        if not any(abs(e.start - event.start) <= 5400 for e in kept[event.venue]):
            kept[event.venue].append(event)
    result = [e for events in kept.values() for e in events]
    if len(result) > MAX_EVENTS:
        log.warning("%d événements annoncés : seuls les %d plus grands sont gardés", len(result), MAX_EVENTS)
        result = sorted(result, key=lambda e: -e.crowd)[:MAX_EVENTS]
    return sorted(result, key=lambda e: e.start)


def read_tourism(path) -> list:
    with io.open(path, encoding="utf-8-sig", newline="") as lines:
        return parse_tourism(lines)
