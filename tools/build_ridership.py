"""Fabrique backend/ridership.json : la demande de voyageurs par ligne de tram et de Bustram.

    uv run --group ridership python -m tools.build_ridership

1. Densité autour de chaque arrêt : population, commerces, bureaux, écoles, gares, parkings…
2. Lien entre cette densité et les trajets de chaque motif (travail, études, achats…), appris sur
   l'enquête Origine-Destination 2015. Tous motifs confondus, commerces et bureaux ne se
   distinguaient pas du centre-ville.
   Le travail et l'université s'appuient aussi sur les emplois réels (répertoire SIRENE).
3. Trajets entre arrêts : ceux de l'enquête, ou un modèle gravitaire par motif pour les arrêts et
   les lignes qu'elle ne connaît pas (ligne 5 et ligne A).
4. Depuis 2015 : croissance de la population autour de chaque arrêt, effet de la gratuité motif par
   motif, puis calage sur la fréquentation de 2026.
"""

import csv
import io
import json
import math
import re
import struct
import time
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

import httpx
import numpy as np
from scipy.optimize import nnls

from backend.ridership import DATA, PARIS, PURPOSES, station_key
from backend.sources import GTFS_URL

PORTAL = "https://data.montpellier3m.fr/sites/default/files/ressources"
CACHE = Path(__file__).resolve().parent.parent / "data" / "ridership"
SURVEYED = ["1", "2", "3", "4"]
TRAMS = [*SURVEYED, "5"]
BUSTRAM = ["A"]
LINES = [*TRAMS, *BUSTRAM]

# Gratuité totale depuis le 21/12/2023, sondage de la Cour des comptes (S2025-1592, p. 50 et 87) :
# hausse nette des trajets, et motifs des trajets supplémentaires. Les courses sont dans « autres ».
FREE_FARE_GROWTH = 0.20
EXTRA_TRIPS = [
    (("loisirs",), 0.44),
    (("travail",), 0.30),
    (("scolaire", "universite"), 0.15),
    (("achats", "divers"), 0.12),
]

# Fréquentation d'un jour de semaine de 2026. La Ville annonce 12,7 millions de voyages en
# septembre : 22 jours de semaine, 4 samedis et 4 dimanches, qui pèsent moins (hypothèse).
# Les trams en font 76 % (2019 : 76,4 %, Cour des comptes ; 2024 : 83,9 millions sur 110).
TRAMS_2026 = 12_700_000 / (22 + 4 * 0.7 + 4 * 0.4) * 0.76
# Ville de Montpellier, bilan des 3 ans de gratuité
# (https://www.montpellier.fr/campagnes/3-ans-de-la-gratuite-des-transports-en-commun) :
# - « + 60 000 voyageurs par jour sur la ligne 5 de tramway » (dans TRAMS_2026) ;
# - « environ 4 700 voyageurs par jour, avec des pointes à 5 220 » sur la ligne A (choix du pic,
#   le quartier Eurêka étant en cours de livraison ; hors TRAMS_2026 car ce n'est pas un tram).
LINE_5 = 60_000
LINE_A = 5_220
# Répartition des autres lignes : 2018, faute de chiffres plus récents (rapport d'activité). Elle
# évolue ensuite avec la population le long de chaque ligne.
DAILY_2018 = {"1": 126_800, "2": 44_700, "3": 69_100, "4": 27_800}

# Hypothèses propres aux lignes absentes de l'enquête de 2015, appliquées à total journalier
# constant (n'affectent pas les lignes 1 à 4) :
# - Ligne 5 : le modèle sous-estime le motif « universite » sur les nouveaux arrêts de campus au
#   nord (Université Paul-Valéry manque au répertoire SIRENE en NAF 85 et la concurrence avec la
#   ligne 1 réduit la part d'emprise des campus). Ce facteur ramène leur part d'études (~41 %) au
#   niveau mesuré en 2015 à Saint-Éloi (42 %) et Triolet (45 %).
LINE_5_UNIVERSITY_STOPS = {
    "universitepaulvalery",
    "polechimiebalard",
    "steloidocteurpezet",
    "agropolis",
    "plandes4seigneurs",
}
LINE_5_UNIVERSITY_WEIGHT = 2.0
# - Ligne A : quartier Eurêka/Millénaire en cours de livraison et rabattement domicile-travail
#   depuis les pôles tram (Place de l'Europe, Notre-Dame de Sablassou), que la densité d'habitants
#   à 300 m ne voit pas. Ce facteur renforce les destinations « travail » du parc d'activités pour
#   retrouver une pointe du matin vers l'emploi (7 h–9 h) et le retour le soir.
LINE_A_WORK_STOPS = {"pinville", "alfrednobel", "eureka", "verchant"}
LINE_A_WORK_WEIGHT = 3.0

# Arrêts renommés depuis 2015.
RENAMED = {
    "universitesdessciencesetlettres": "universitemontpelliertriolet",
    "occitanie": "occitaniehopitauxfacultes",
    "louisblanc": "louisblancagoradeladanse",
    "malbosc": "malboscdomainedo",
    "boutonnet": "boutonnetcitedesarts",
    "stmartin": "stmartinlejam",
}
RENAMED_BY_LINE = {
    ("1", "placealbert1er"): "albert1erstcharles",
    ("4", "placealbert1er"): "albert1erjardindesplantes",
    ("3", "garestroch"): "garestrochrepublique",
    ("4", "garestroch"): "garestrochrepublique",
    ("3", "rivesdulez"): "rivesdulezconsulsdemer",
    ("3", "stdenis"): "gambetta",
    ("4", "stdenis"): "stguilhemcourreau",
}
# Motifs de l'enquête -> (motif du modèle, motif affiché). Écoles et universités attirent
# différemment, les loisirs et les démarches aussi.
HOME = "1"
MOTIVES = {
    "2": ("travail", "work"),
    "3": ("scolaire", "study"),
    "4": ("universite", "study"),
    "5": ("achats", "shopping"),
    "6": ("loisirs", "other"),
}
OTHER = ("divers", "other")
MODELS = dict([*MOTIVES.values(), OTHER])

OVERPASS = """[out:json][timeout:60][bbox:43.53,3.75,43.71,4.00];(
nwr[amenity~"^(school|college|university|hospital|clinic|cinema|theatre|marketplace|townhall|restaurant|cafe|bar|fast_food|courthouse)$"];
nwr[shop];nwr[office];nwr[railway=station];
nwr[landuse~"^(commercial|industrial|retail)$"];
);out tags bb;"""

# Commerces pour lesquels on se déplace, par opposition à ceux du quartier (boulangerie, coiffeur…).
DESTINATION_SHOPS = set(
    "clothes shoes jewelry gift books toys cosmetics perfumery fashion_accessories bag leather "
    "boutique watches sports outdoor electronics computer mobile_phone games video_games music "
    "musical_instrument hifi interior_decoration houseware furniture chocolate variety_store "
    "fabric stationery photo camera tea wine confectionery".split()
)
SHOP_AREA_M2 = 150  # un centre commercial compte pour autant de boutiques que sa surface en contient

# Employeurs actifs autour de Montpellier, avec leur tranche d'effectifs et leur position.
SIRENE_URL = (
    "https://public.opendatasoft.com/api/explore/v2.1/catalog/datasets/"
    "economicref-france-sirene-v3/exports/csv"
)
SIRENE_PARAMS = {
    "where": "within_distance(geolocetablissement, geom'POINT(3.88 43.61)', 16km) and "
    "etatadministratifetablissement='Actif' and trancheeffectifsetablissementtriable>=1",
    "select": "trancheeffectifsetablissement,activiteprincipaleetablissement,geolocetablissement",
}
# Un siège déclare des agents qui travaillent ailleurs (mairie, département…). Ce plafond est
# celui qui prédit le mieux les arrêts non vus, parmi 200, 500, 1 000, 1 500, 3 000 et aucun.
MAX_JOBS = 1500
TEACHING = "85"  # code NAF

POPULATION_SURVEY = "2016"  # l'année la plus proche de l'enquête faite avec la même méthode
STEADY_PEOPLE = 500  # amortit la croissance là où presque personne n'habitait

# L'enquête date de 2015 : même bien renseigné, un trajet lui doit au plus cette part, le reste
# venant du modèle. Un trajet qui n'a que FEW_ANSWERS réponses ne lui en doit que la moitié.
SURVEY_TRUST = 0.5
FEW_ANSWERS = 5
# Le total d'un arrêt est bien mieux connu que chacun de ses trajets : avec ce nombre de réponses,
# il doit la moitié à l'enquête, et presque tout au-delà de mille.
STOP_ANSWERS = 100
# De même pour ses horaires : un quartier d'habitation se remplit le matin, un campus l'après-midi.
SCHEDULE_ANSWERS = 30

# Entre arrêts voisins, on va au mieux desservi : 2 fois plus de trams attirent 4 fois plus. Sans
# ce partage, les commerces du centre compteraient autant pour Du Guesclin que pour Comédie.
COMPETITION = 2
SAME_STOP_M = 150  # deux noms pour un même lieu (Gambetta et Gambetta - Chaptal), pas concurrents

# Revenu médian et contours des quartiers (IRIS). À population égale, un quartier modeste prend plus
# le tram. Les ménages sans voiture et les trajets domicile-travail en transports en commun, testés
# aussi, n'améliorent plus la prédiction des arrêts non vus une fois le revenu pris en compte.
INCOME_URL = (
    "https://www.insee.fr/fr/statistiques/fichier/8229323/BASE_TD_FILO_IRIS_2021_DISP_CSV.zip"
)
DISTRICTS_URL = (
    "https://public.opendatasoft.com/api/explore/v2.1/catalog/datasets/"
    "georef-france-iris/exports/geojson"
)
DISTRICTS_PARAMS = {
    "where": "within_distance(geo_point_2d, geom'POINT(3.88 43.61)', 16km)",
    "select": "iris_code,geo_shape",
}

# Voyageurs par an de chaque gare : Sud de France ne pèse pas autant que Saint-Roch.
STATIONS_URL = (
    "https://ressources.data.sncf.com/api/explore/v2.1/catalog/datasets/"
    "frequentation-gares/exports/json"
)
STATIONS_PARAMS = {
    "where": "startswith(code_postal, '34')",
    "select": "code_uic_complet,total_voyageurs_2025",
}

METERS_LAT = 111_132
METERS_LON = 111_320 * math.cos(math.radians(43.6))
DENSITIES = [
    "population", "commerces", "zones_commerciales", "sorties", "bureaux", "activite",
    "scolaire", "universite", "sante", "gare", "parking", "emplois", "enseignement",
]
# Utiles à un seul motif : ailleurs, elles n'améliorent pas la prédiction des arrêts non vus.
ONLY_FOR = {"emplois": "travail", "enseignement": "universite"}


def fetch(client, name: str, url: str, **kwargs) -> bytes:
    path = CACHE / name
    if not path.exists():
        for attempt in range(4):
            response = client.request("POST" if "data" in kwargs else "GET", url, **kwargs)
            if response.status_code < 429:
                break
            time.sleep(7 * (attempt + 1))
        response.raise_for_status()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(response.content)
    return path.read_bytes()


# ---------- Lecture des sources ----------


def read_tram_stops(gtfs: bytes, selected=TRAMS):
    """Position des arrêts, lignes desservies, parcours de chaque ligne et passages par arrêt.

    La desserte est toujours normée sur la moyenne des seuls arrêts de tram (`TRAMS`), afin que
    l'ajout d'une ligne de Bustram ne décale pas l'échelle apprise sur les trams.
    """
    selected_set, tram_set = set(selected), set(TRAMS)
    with zipfile.ZipFile(io.BytesIO(gtfs)) as archive:

        def rows(name):
            with archive.open(f"{name}.txt") as f:
                yield from csv.DictReader(io.TextIOWrapper(f, "utf-8-sig"))

        days = Counter(r["service_id"] for r in rows("calendar_dates") if r["exception_type"] == "1")
        trips = [r for r in rows("trips") if r["route_id"] in selected_set]
        line_of = {r["trip_id"]: r["route_id"] for r in trips}
        runs = {r["trip_id"]: days[r["service_id"]] for r in trips}
        stops = {r["stop_id"]: r for r in rows("stops") if r["stop_lat"]}
        sequences = defaultdict(list)
        for r in rows("stop_times"):
            if r["trip_id"] in line_of:
                sequences[r["trip_id"]].append((int(r["stop_sequence"]), r["stop_id"]))
    places, lines, patterns = defaultdict(list), defaultdict(set), defaultdict(set)
    passages, tram_passages = Counter(), Counter()
    for trip_id, sequence in sequences.items():
        line = line_of[trip_id]
        pattern = []
        for _, stop_id in sorted(sequence):
            stop = stops[stop_id]
            key = station_key(stop["stop_name"])
            places[key].append((float(stop["stop_lat"]), float(stop["stop_lon"])))
            lines[key].add(line)
            passages[key] += runs[trip_id]
            if line in tram_set:
                tram_passages[key] += runs[trip_id]
            pattern.append(key)
        patterns[line].add(tuple(pattern))
    service = np.array([passages[k] for k in places], float)
    mean = np.mean([tram_passages[k] for k in places if k in tram_passages]) if tram_passages else service.mean()
    places = {k: tuple(np.mean(v, axis=0)) for k, v in places.items()}
    return places, lines, patterns, service / mean


def read_survey(content: bytes) -> list:
    """[(ligne, montée, descente, tranche 0-9, voyageurs par jour, motif, retour)]

    Le motif est celui du bout de trajet qui n'est pas le domicile ; `retour` : on rentre chez soi.
    """
    text = zipfile.ZipFile(io.BytesIO(content)).read("bdd_od_tam-data.csv")
    try:
        text = text.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = text.decode("latin-1")
    dialect = csv.Sniffer().sniff(text[:3000], ";,\t")

    def current(line, name):
        key = station_key(name)
        return RENAMED_BY_LINE.get((line, key)) or RENAMED.get(key, key)

    return [
        (
            r["LIGNE"],
            current(r["LIGNE"], r["LIBARRETA2"]),
            current(r["LIGNE"], r["LIBARRETB2"]),
            int(r["TH"]) - 1,
            float(r["POIDSL"].replace(",", ".")),
            MOTIVES.get(r["MOTIFO"] if r["MOTIFD"] == HOME else r["MOTIFD"], OTHER)[0],
            r["MOTIFD"] == HOME,
        )
        for r in csv.DictReader(io.StringIO(text), dialect=dialect)
        if r["LIGNE"] in SURVEYED and r["TH"] and r["POIDSL"]
    ]


def lambert93(lat: float, lon: float) -> tuple:
    e, n, c = 0.0818191910428158, 0.725607765053267, 11754255.426096
    phi = math.radians(lat)
    iso = math.log(
        math.tan(math.pi / 4 + phi / 2)
        * ((1 - e * math.sin(phi)) / (1 + e * math.sin(phi))) ** (e / 2)
    )
    gamma, r = n * math.radians(lon - 3), c * math.exp(-n * iso)
    return 700000 + r * math.sin(gamma), 12655612.049876 - r * math.cos(gamma)


def read_population(content: bytes, year: str = "") -> tuple:
    """Points de population : coordonnées Lambert 93 et habitants."""
    archive = zipfile.ZipFile(io.BytesIO(content))
    name = f"MMM_MMM_PopFine_{year}" if year else "MMM_MMM_PopFine"
    shp, dbf = (archive.read(f"{name}.{ext}") for ext in ("shp", "dbf"))
    count, header, size = struct.unpack("<IHH", dbf[4:12])
    offset, position = 1, 32
    while not dbf[position : position + 3].lower() == b"pop":
        offset += dbf[position + 16]
        position += 32
    width = dbf[position + 16]
    starts = (header + i * size + offset for i in range(count))
    people = np.array([float(dbf[s : s + width] or 0) for s in starts])
    points = [struct.unpack("<dd", shp[100 + i * 28 + 12 : 100 + i * 28 + 28]) for i in range(count)]
    return np.array(points), people


def shop_weight(tags: dict, area_m2: float) -> float:
    """Poids d'un commerce dans les sorties d'achats ; 0 s'il est de proximité, ou vacant."""
    kind = tags.get("shop")
    if kind in ("mall", "department_store"):
        return max(1.0, min(area_m2, 60_000) / SHOP_AREA_M2)
    return float(kind in DESTINATION_SHOPS)


def inside(points: np.ndarray, ring: np.ndarray) -> np.ndarray:
    """Points situés dans un polygone : une demi-droite partant de chacun coupe son contour un
    nombre impair de fois."""
    x, y = points.T
    result = np.zeros(len(points), bool)
    for (ax, ay), (bx, by) in zip(ring, ring[1:]):
        if ay != by:
            result ^= ((ay > y) != (by > y)) & (x < (bx - ax) * (y - ay) / (by - ay) + ax)
    return result


def tram_use(points: np.ndarray, income: bytes, districts: bytes) -> np.ndarray:
    """Usage du tram par habitant en chaque point : l'inverse du revenu du quartier (1 = médian)."""
    archive = zipfile.ZipFile(io.BytesIO(income))
    name = next(n for n in archive.namelist() if not n.startswith("meta"))
    rows = csv.DictReader(io.TextIOWrapper(archive.open(name), "utf-8-sig"), delimiter=";")
    known = {r["IRIS"]: float(r["DISP_MED21"]) for r in rows if r["DISP_MED21"].isdigit()}
    result = np.full(len(points), np.nan)
    for feature in json.loads(districts)["features"]:
        code, shape = feature["properties"]["iris_code"][0], feature["geometry"]
        if code in known:
            polygons = shape["coordinates"]
            for polygon in [polygons] if shape["type"] == "Polygon" else polygons:
                ring = np.array([lambert93(lat, lon) for lon, lat in polygon[0]])
                result[inside(points, ring)] = known[code]
    # Revenu non publié (quartier peu peuplé, petite commune) : supposé médian.
    return np.nan_to_num(np.nanmedian(result) / result, nan=1.0)


def read_jobs(content: bytes) -> dict:
    """Emplois par lieu : [(lat, lon, emplois)], tous puis enseignement seul."""
    groups = defaultdict(list)
    for r in csv.DictReader(io.StringIO(content.decode("utf-8-sig")), delimiter=";"):
        if not r["geolocetablissement"]:
            continue
        lat, lon = map(float, r["geolocetablissement"].split(","))
        # « 10 à 19 salariés », « 1 000 à 1 999 salariés » : milieu géométrique de la tranche.
        text = re.sub(r"\s", "", r["trancheeffectifsetablissement"])
        low, high = map(int, re.search(r"(\d+)(?:à|ou)(\d+)", text).groups())
        jobs = min(math.sqrt(low * high), MAX_JOBS)
        groups["emplois"].append((lat, lon, jobs))
        if r["activiteprincipaleetablissement"].startswith(TEACHING):
            groups["enseignement"].append((lat, lon, jobs))
    return groups


def read_places(osm: bytes, parking: bytes, stations: bytes) -> dict:
    """Lieux par catégorie : [(lat, lon, importance)]. Campus, hôpitaux et zones comptent en ha."""
    groups = defaultdict(list)
    travellers = {  # OpenStreetMap omet le dernier chiffre du code, qui sert de contrôle
        str(r["code_uic_complet"])[:7]: r["total_voyageurs_2025"] or 0 for r in json.loads(stations)
    }
    for item in json.loads(osm)["elements"]:
        tags, box = item.get("tags", {}), item.get("bounds")
        if box:
            lat = (box["minlat"] + box["maxlat"]) / 2
            lon = (box["minlon"] + box["maxlon"]) / 2
            height = (box["maxlat"] - box["minlat"]) * METERS_LAT
            area = min(height * (box["maxlon"] - box["minlon"]) * METERS_LON / 1e4, 60)
        else:
            lat, lon, area = item["lat"], item["lon"], 0
        amenity = tags.get("amenity")
        kinds = {
            "commerces": "shop" in tags or amenity == "marketplace",
            "sorties": amenity
            in ("restaurant", "cafe", "bar", "fast_food", "cinema", "theatre"),
            "bureaux": "office" in tags or amenity in ("townhall", "courthouse"),
            "scolaire": amenity in ("school", "college"),
        }
        if tags.get("railway") == "station":
            groups["gare"].append((lat, lon, travellers.get(tags.get("uic_ref"), 0)))
        for kind, matches in kinds.items():
            if matches:
                groups[kind].append((lat, lon, 1))
        if tags.get("landuse") == "retail" or tags.get("shop") == "mall":
            groups["zones_commerciales"].append((lat, lon, area))
        if tags.get("landuse") in ("commercial", "industrial"):
            groups["activite"].append((lat, lon, area))
        if amenity == "university":
            groups["universite"].append((lat, lon, max(area, 1)))
        if amenity in ("hospital", "clinic"):
            groups["sante"].append((lat, lon, max(area, 1)))
    for feature in json.loads(parking)["features"]:
        lon, lat = feature["geometry"]["coordinates"]
        groups["parking"].append((lat, lon, feature["properties"]["nb_pr"] or 0))
    return groups


# ---------- Modèle ----------


def weight(distance: np.ndarray, reach: float) -> np.ndarray:
    """L'influence d'un lieu décroît avec la distance à pied."""
    return np.where(distance < 900, np.exp(-((distance / reach) ** 2) / 2), 0)


def residents(places: dict, population: tuple) -> np.ndarray:
    """Habitants autour de chaque arrêt."""
    points, people = population
    result = []
    for lat, lon in places.values():
        x, y = lambert93(lat, lon)
        result.append((people * weight(np.hypot(points[:, 0] - x, points[:, 1] - y), 300)).sum())
    return np.array(result)


def hub_service(places: dict, service: np.ndarray) -> np.ndarray:
    """Desserte de chaque arrêt, avec celle des autres noms du même lieu."""
    stops = np.array(list(places.values())) * [METERS_LAT, METERS_LON]
    apart = np.hypot(*(stops[:, None, k] - stops[None, :, k] for k in (0, 1)))
    return (apart < SAME_STOP_M) @ service


def catchment(distances, sizes, service, hub) -> np.ndarray:
    """Importance des lieux (colonnes) qui revient à chaque arrêt (lignes).

    Un lieu compte selon l'arrêt le plus proche, puis se partage entre tous ceux à portée.
    """
    near = weight(distances, 300)
    appeal = near * (service * hub ** (COMPETITION - 1))[:, None]
    share = appeal / np.maximum(appeal.sum(axis=0), 1e-12)
    return (sizes * near.max(axis=0) * share).sum(axis=1)


def densities(places: dict, population: tuple, groups: dict, service: np.ndarray) -> np.ndarray:
    """Une ligne par arrêt, une colonne par type de lieu."""

    def distances(stops, points):
        return np.hypot(*(stops[:, None, k] - points[None, :, k] for k in (0, 1)))

    hub = hub_service(places, service)
    points, people = population
    stops = np.array([lambert93(*place) for place in places.values()])
    columns = [catchment(distances(stops, points), people, service, hub)]
    meters = np.array([METERS_LAT, METERS_LON])
    stops = np.array(list(places.values())) * meters
    for kind in DENSITIES[1:]:
        items = np.array(groups[kind], float)
        apart = distances(stops, items[:, :2] * meters)
        columns.append(catchment(apart, items[:, 2], service, hub))
    return np.array(columns).T


def fit(features: np.ndarray, observed: np.ndarray, target: np.ndarray) -> np.ndarray:
    """Coefficients positifs : un lieu de plus ne peut pas faire baisser la fréquentation."""
    x, y = features[observed], target[observed]
    scale = 1 / np.sqrt(y + 200)
    weighted = x * scale[:, None]
    ridge = np.diag(0.005 * weighted.sum(axis=0))
    return nnls(np.vstack([weighted, ridge]), np.r_[y * scale, np.zeros(x.shape[1])])[0]


def cross_predict(observed, models) -> np.ndarray:
    """Chaque arrêt est prédit par des modèles (facteurs, cible) qui ne l'ont jamais vu."""
    return np.array(
        [sum(f[i] @ fit(f, observed[observed != i], y) for f, y in models) for i in observed]
    )


def accuracy(predicted, actual) -> str:
    ranks = [np.argsort(np.argsort(v)) for v in (predicted, actual)]
    ratio = np.exp(np.abs(np.log((predicted + 50) / (actual + 50))))
    return (
        f"corrélation de rang {np.corrcoef(*ranks)[0, 1]:.2f}, "
        f"écart médian ×{np.median(ratio):.2f}, 9 arrêts sur 10 sous ×{np.quantile(ratio, 0.9):.1f}"
    )


def cross_validate(features, observed, target) -> str:
    return accuracy(cross_predict(observed, [(features, target)]), target[observed])


def survey_share(answers: int) -> float:
    """Part de l'enquête, face au modèle, dans l'estimation d'un trajet."""
    return SURVEY_TRUST * answers / (answers + FEW_ANSWERS)


def rebalance(trips: np.ndarray, totals: np.ndarray) -> np.ndarray:
    """Coefficient de chaque trajet (départ, arrivée) pour que chaque arrêt retrouve son total de
    montées et descentes, en gardant autant que possible la répartition entre destinations."""
    factors = np.ones(len(totals))
    for _ in range(200):
        current = trips * factors[:, None] * factors
        ends = current.sum(axis=0) + current.sum(axis=1)
        factors *= np.sqrt(np.divide(totals, ends, out=np.ones(len(totals)), where=ends > 0))
    return factors[:, None] * factors


def reschedule(trips: np.ndarray, survey: np.ndarray, answers: np.ndarray) -> np.ndarray:
    """Coefficient de chaque trajet (départ, arrivée, tranche) pour que les montées et les descentes
    de chaque arrêt se répartissent dans la journée comme dans l'enquête, si elle a assez de réponses.
    """
    targets = []
    for axis in (1, 0):  # montées de chaque arrêt, puis descentes
        now, seen, asked = trips.sum(axis=axis), survey.sum(axis=axis), answers.sum(axis=axis)
        trust = (asked / (asked + SCHEDULE_ANSWERS))[:, None]
        daily = now.sum(axis=1, keepdims=True)
        seen = seen / np.maximum(seen.sum(axis=1, keepdims=True), 1e-9) * daily
        targets.append(trust * seen + (1 - trust) * now)
    boarding, leaving = targets
    # Autant de montées que de descentes dans chaque tranche.
    both = (boarding.sum(axis=0) + leaving.sum(axis=0)) / 2
    boarding = boarding * both / np.maximum(boarding.sum(axis=0), 1e-9)
    leaving = leaving * both / np.maximum(leaving.sum(axis=0), 1e-9)
    result = trips.copy()
    for _ in range(100):
        result *= (boarding / np.maximum(result.sum(axis=1), 1e-9))[:, None, :]
        result *= (leaving / np.maximum(result.sum(axis=0), 1e-9))[None, :, :]
    return result / np.maximum(trips, 1e-12)


def build(places, lines, patterns, service, survey, matrix, daily, extra=None) -> dict:
    """Estime les trajets des trams (appris sur 1–4), puis ceux des lignes de Bustram (`extra`)
    avec les mêmes coefficients afin que l'ajout du Bustram ne perturbe pas les lignes 1 à 5."""
    keys = list(places)
    index = {k: i for i, k in enumerate(keys)}
    size, models, groups = len(keys), list(MODELS), len(PURPOSES)

    homes, places_of = (np.zeros((len(models), size)) for _ in range(2))  # bouts de trajet
    profiles = np.zeros((len(models), 2, 10))  # aller, retour, par tranche
    pairs = defaultdict(lambda: np.zeros((groups, 10)))  # {(ligne, a, b): par motif et tranche}
    answers = defaultdict(int)
    distances, weights = [], []

    def distance(coords, a, b):
        (lat1, lon1), (lat2, lon2) = coords[a], coords[b]
        return math.hypot((lat1 - lat2) * METERS_LAT, (lon1 - lon2) * METERS_LON)

    for line, a, b, band, weight, model, back in survey:
        if a not in index or b not in index:
            raise ValueError(f"Arrêt de l'enquête sans équivalent actuel : {a} ou {b}")
        m = models.index(model)
        home, place = (b, a) if back else (a, b)
        homes[m, index[home]] += weight
        places_of[m, index[place]] += weight
        profiles[m, int(back), band] += weight
        pairs[line, a, b][PURPOSES.index(MODELS[model]), band] += weight
        answers[line, a, b] += 1
        distances.append(distance(places, a, b))
        weights.append(weight)
    profiles /= profiles.sum(axis=(1, 2), keepdims=True)

    total = (homes + places_of).sum(axis=0) / 2
    observed = np.flatnonzero(total > 30)
    max_observed = matrix[observed].max(axis=0)
    names = [*DENSITIES, "desserte"] * 2

    def make_features(stop_places, stop_matrix, stop_service):
        # Un même quartier donne plus de voyageurs là où les trams sont plus nombreux.
        nearby = np.c_[stop_matrix / max_observed, np.ones(len(stop_places))]
        return np.c_[nearby, nearby * hub_service(stop_places, stop_service)[:, None]]

    def factors(feat, model=None):
        """Facteurs utiles à un motif ; les autres colonnes sont mises à zéro."""
        useless = [i for i, name in enumerate(names) if ONLY_FOR.get(name, model) != model]
        result = feat.copy()
        result[:, useless] = 0
        return result

    features = make_features(places, matrix, service)
    common, home_coefs, place_coefs, fitted = factors(features), [], [], []
    for y in homes:
        home_coefs.append(fit(common, observed, y))
    for model, y in zip(models, places_of):
        useful = factors(features, model)
        fitted.append((useful, y))
        coefficients = fit(useful, observed, y)
        place_coefs.append(coefficients)
        parts = Counter()
        for name, part in zip(names, (useful[observed] * coefficients).sum(axis=0)):
            parts[name] += part
        parts = [(part / parts.total(), name) for name, part in parts.most_common()]
        print(f"{model} : {y.sum() / total.sum():.0%} des trajets,", cross_validate(useful, observed, y))
        print("   attirés par", ", ".join(f"{n} {p:.0%}" for p, n in parts if p >= 0.01))
    print("Tous motifs, sur", len(observed), "arrêts :", accuracy(
        cross_predict(observed, [*((common, y) for y in homes), *fitted]) / 2, total[observed]))

    # Attrait selon la distance : faible à pied, maximal vers 1,7 km, puis décroissant. Cette
    # portée redonne la distance moyenne de l'enquête, compte tenu de la position des arrêts.
    reach = np.average(distances, weights=weights) / 1.5

    def predict(feat):
        mh = np.array([factors(feat) @ coef for coef in home_coefs])
        mp = np.array([factors(feat, m) @ coef for m, coef in zip(models, place_coefs)])
        return mh, mp

    # Poids propres aux lignes modélisées seules (hypothèses explicites, à total journalier constant).
    adjustments = {
        "5": ("universite", LINE_5_UNIVERSITY_STOPS, LINE_5_UNIVERSITY_WEIGHT),
        "A": ("travail", LINE_A_WORK_STOPS, LINE_A_WORK_WEIGHT),
    }

    def build_lines(line_list, stop_places, stop_lines, stop_patterns, mh, mp):
        stop_keys = list(stop_places)
        stop_index = {k: i for i, k in enumerate(stop_keys)}
        stop_size = len(stop_keys)
        served = np.array([len(stop_lines[k]) for k in stop_keys])

        def attraction(a, b):
            d = distance(stop_places, a, b)
            return d * math.exp(-d / reach)

        built = {}
        for line in line_list:
            mh_line, mp_line = mh, mp
            if line in adjustments:
                model_name, target_stops, factor = adjustments[line]
                mp_line = mp.copy()
                m_idx = models.index(model_name)
                for stop in target_stops:
                    if stop in stop_index:
                        mp_line[m_idx, stop_index[stop]] *= factor
            surveyed = {k for (l, a, b) in pairs if l == line for k in (a, b)}
            reachable = {
                (a, b)
                for pattern in stop_patterns[line]
                for i, a in enumerate(pattern)
                for b in pattern[i + 1 :]
                if a != b
            }
            targets, origins = defaultdict(set), defaultdict(set)
            for a, b in reachable:
                targets[a].add(b)
                origins[b].add(a)
            leaving = [mh_line, mp_line]  # aller : du domicile au lieu ; retour : l'inverse
            coming = [mp_line, mh_line]
            pull = {
                a: [sum(c[:, stop_index[b]] * attraction(a, b) for b in bs) for c in coming]
                for a, bs in targets.items()
            }
            push = {
                b: [sum(v[:, stop_index[a]] * attraction(a, b) for a in sources) for v in leaving]
                for b, sources in origins.items()
            }

            def modelled(a, b):
                """Moyenne des points de vue du départ et de l'arrivée, chaque arrêt partageant ses
                voyageurs entre ses lignes."""
                i, j = stop_index[a], stop_index[b]
                counts = np.zeros((groups, 10))
                for back in (0, 1):
                    both = leaving[back][:, i] * coming[back][:, j] * attraction(a, b)
                    flow = (
                        both / served[i] / np.maximum(pull[a][back], 1e-9)
                        + both / served[j] / np.maximum(push[b][back], 1e-9)
                    ) / 2
                    for m, model in enumerate(models):
                        counts[PURPOSES.index(MODELS[model])] += flow[m] * profiles[m, back]
                return counts

            flows = {(a, b): modelled(a, b) for a, b in sorted(reachable)}
            known = [(a, b) for a, b in flows if a in surveyed and b in surveyed]
            if known:  # l'enquête et le modèle comptent autant de voyageurs sur la ligne
                level = sum(pairs[line, *k].sum() for k in known if (line, *k) in pairs)
                level /= sum(flows[k].sum() for k in known)
                flows = {k: counts * level for k, counts in flows.items()}
            trips = []
            for a, b in flows:
                counts = flows[a, b]
                n = answers.get((line, a, b), 0)
                if n:
                    trust = survey_share(n)
                    counts = trust * pairs[line, a, b] + (1 - trust) * counts
                trips.append([a, b, counts])
            flow, surveyed_ends, asked = (
                np.zeros((stop_size, stop_size)),
                np.zeros(stop_size),
                np.zeros(stop_size),
            )
            for a, b, counts in trips:
                flow[stop_index[a], stop_index[b]] = counts.sum()
                for k in (stop_index[a], stop_index[b]):
                    surveyed_ends[k] += pairs[line, a, b].sum() if (line, a, b) in pairs else 0
                    asked[k] += answers.get((line, a, b), 0)
            trust = asked / (asked + STOP_ANSWERS)
            ends = flow.sum(axis=0) + flow.sum(axis=1)
            correction = rebalance(flow, trust * surveyed_ends + (1 - trust) * ends)
            trips = [(a, b, counts * correction[stop_index[a], stop_index[b]]) for a, b, counts in trips]
            flow, seen = np.zeros((stop_size, stop_size, 10)), np.zeros((stop_size, stop_size, 10))
            asked = np.zeros((stop_size, stop_size))
            for a, b, counts in trips:
                flow[stop_index[a], stop_index[b]] = counts.sum(axis=0)
                if (line, a, b) in pairs:
                    seen[stop_index[a], stop_index[b]] = pairs[line, a, b].sum(axis=0)
                    asked[stop_index[a], stop_index[b]] = answers[line, a, b]
            correction = reschedule(flow, seen, asked)
            trips = [(a, b, counts * correction[stop_index[a], stop_index[b]]) for a, b, counts in trips]
            scale = daily[line] / sum(t[2].sum() for t in trips)
            shares = sum(t[2].sum(axis=1) for t in trips) * scale / daily[line]
            print(f"Ligne {line} : ×{scale:.2f} pour {daily[line]:.0f} voyageurs,",
                  ", ".join(f"{p} {s:.0%}" for p, s in zip(PURPOSES, shares)))
            built[line] = [
                [a, b, [[compact(c * scale) for c in row] for row in counts]]
                for a, b, counts in trips
                if counts.sum() * scale >= 1
            ]
        return built

    result = build_lines(TRAMS, places, lines, patterns, *predict(features))
    if extra is not None:
        all_places, all_lines, all_patterns, all_service, all_matrix = extra
        extra_features = make_features(all_places, all_matrix, all_service)
        result |= build_lines(BUSTRAM, all_places, all_lines, all_patterns, *predict(extra_features))
    return result


def free_fare(survey: list) -> list:
    """Applique à l'enquête de 2015 la hausse de chaque motif due à la gratuité."""
    weights = defaultdict(float)
    for *_, weight, model, _ in survey:
        weights[model] += weight
    growth = {}
    for models, share in EXTRA_TRIPS:
        extra = FREE_FARE_GROWTH * share * sum(weights.values()) / sum(weights[m] for m in models)
        growth |= dict.fromkeys(models, 1 + extra)
    print("Gratuité :", ", ".join(f"{m} +{g - 1:.0%}" for m, g in growth.items()))
    return [(*trip, weight * growth[model], model, back) for *trip, weight, model, back in survey]


def growth_around(places: dict, before: tuple, after: tuple) -> dict:
    """Croissance de la population autour de chaque arrêt."""
    old, new = residents(places, before), residents(places, after)
    return dict(zip(places, (new + STEADY_PEOPLE) / (old + STEADY_PEOPLE)))


def daily_totals(survey: list, growth: dict) -> dict:
    """Voyageurs par jour de chaque ligne ; sa part de 2018 suit la population de ses voyageurs."""
    then, now = Counter(), Counter()
    for line, a, b, _, weight, _, back in survey:
        then[line] += weight
        now[line] += weight * growth.get(b if back else a, 1)
    shares = {line: daily * now[line] / then[line] for line, daily in DAILY_2018.items()}
    print("Part de chaque ligne :", ", ".join(
        f"{k} {DAILY_2018[k] / sum(DAILY_2018.values()):.1%} -> {v / sum(shares.values()):.1%}"
        for k, v in shares.items()))
    scale = (TRAMS_2026 - LINE_5) / sum(shares.values())
    return {**{line: v * scale for line, v in shares.items()}, "5": LINE_5, "A": LINE_A}


def grow(survey: list, places: dict, before: tuple, after: tuple) -> list:
    """Fait suivre aux trajets de 2015 la population autour de l'arrêt du domicile."""
    growth = growth_around(places, before, after)
    most = sorted(growth.items(), key=lambda item: -item[1])[:8]
    print("Population :", ", ".join(f"{k} +{g - 1:.0%}" for k, g in most))
    return [
        (line, a, b, band, weight * growth.get(b if back else a, 1), model, back)
        for line, a, b, band, weight, model, back in survey
    ]


def compact(value: float) -> float:
    value = round(float(value), 1)
    return int(value) if value.is_integer() else value


def school_holidays(content: bytes) -> list:
    periods = set()
    for r in json.loads(content)["results"]:
        if r["population"] == "Enseignants":
            continue
        start, end = (
            datetime.fromisoformat(r[k]).astimezone(PARIS).date().isoformat()
            for k in ("start_date", "end_date")
        )
        # Un pont d'un seul jour est publié avec la même date au début et à la fin.
        if start == end and r["description"].startswith("Pont"):
            end = (date.fromisoformat(end) + timedelta(1)).isoformat()
        if start < end:
            periods.add((start, end))
    return sorted(periods)


def main():
    with httpx.Client(timeout=90, headers={"User-Agent": "transit-research/1.0"}) as client:
        gtfs = fetch(client, "gtfs.zip", GTFS_URL)
        survey = fetch(client, "odtc.zip", f"{PORTAL}/MMM_MMM_ODTC2015.zip")
        population = fetch(client, "population.zip", f"{PORTAL}/MMM_MMM_PopFine.zip")
        archives = fetch(
            client, "population_archives.zip", f"{PORTAL}/MMM_MMM_PopFine_Archives.zip"
        )
        stations = fetch(client, "stations.json", STATIONS_URL, params=STATIONS_PARAMS)
        income = fetch(client, "income.zip", INCOME_URL)
        districts = fetch(client, "districts.json", DISTRICTS_URL, params=DISTRICTS_PARAMS)
        sirene = fetch(client, "sirene.csv", SIRENE_URL, params=SIRENE_PARAMS)
        parking = fetch(client, "parking.json", f"{PORTAL}/MMM_MMM_ParkingTram.json")
        osm = fetch(
            client, "osm.json", "https://overpass-api.de/api/interpreter", data={"data": OVERPASS}
        )
        calendar = fetch(
            client,
            "calendar.json",
            "https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/"
            "fr-en-calendrier-scolaire/records",
            params={
                "where": "location='Montpellier' and end_date>=now()",
                "limit": 100,
            },
        )
    places, lines, patterns, service = read_tram_stops(gtfs, TRAMS)
    all_places, all_lines, all_patterns, all_service = read_tram_stops(gtfs, LINES)
    people = read_population(population)
    nearby = read_places(osm, parking, stations) | read_jobs(sirene)
    points, count = people
    riders = points, count * tram_use(points, income, districts)
    matrix = densities(places, riders, nearby, service)
    all_matrix = densities(all_places, riders, nearby, all_service)
    trips = read_survey(survey)
    with zipfile.ZipFile(io.BytesIO(archives)) as archive:
        people_2018 = read_population(archive.read("MMM_MMM_PopFine_2018.zip"))
    daily = daily_totals(trips, growth_around(places, people_2018, people))
    trips = free_fare(grow(trips, places, read_population(archives, POPULATION_SURVEY), people))
    extra = (all_places, all_lines, all_patterns, all_service, all_matrix)
    trips = build(places, lines, patterns, service, trips, matrix, daily, extra=extra)
    data = {"school_holidays": school_holidays(calendar), "trips": trips}
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    DATA.write_text(text.replace('],["', '],\n["') + "\n", encoding="utf-8")
    print(DATA.name, len(text) // 1024, "ko")


if __name__ == "__main__":
    main()
