"""Fabrique backend/season.json : l'effet de chaque jour du calendrier, sans liste de fêtes.

    uv run --group ridership python -m tools.build_season

Montpellier ne publie pas de validations quotidiennes ; l'Île-de-France, si, station par station.
Chaque jour, on compare les stations selon les commerces et les bureaux réels qui les entourent :
la régression sépare les trajets d'achats des autres. Sans les bureaux, les quartiers d'affaires,
pleins de boutiques mais vides pendant les fêtes, faisaient croire à une baisse des achats.
Les mêmes dates sont ensuite rapprochées d'une année à l'autre : ce qui revient chaque année
(Noël, Fête de la musique…) ressort de lui-même.
"""

import io
import json
import zipfile
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime, timedelta

import httpx
import numpy as np

from backend.ridership import PARIS, SEASON, day_kind, public_holidays

from .build_ridership import CACHE, METERS_LAT, fetch, shop_weight

IDFM = "https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets"
FOLDER = "idfm"
YEARS = [2017, 2018, 2019, 2022, 2023, 2024]  # sans le Covid ; 2025 est dans un autre format
CALENDAR_START = date(2017, 9, 1)  # avant, le calendrier scolaire n'est pas publié
STRIKE = (date(2019, 12, 5), date(2020, 1, 31))
BOX = (48.80, 2.22, 48.93, 2.47)  # Paris et ses abords
PLACES = (
    "[out:json][timeout:100][bbox:{},{},{},{}];(nwr[shop];nwr[amenity=marketplace];nwr[office];"
    "nwr[landuse=retail];nwr[landuse=commercial];);out tags bb;"
)
# Part des entrées en station faites en sortant d'un commerce : la moitié des trajets d'achats
# (10,7 %), rapportée aux trajets hors études. Enquête de Montpellier, 2015.
SHOPPING_SHARE = 0.107 / 2 / (1 - 0.293)
OFFICE_SHARE = 0.2  # ordre de grandeur ; sans influence sur l'effet trouvé pour les achats
METERS_LON = 111_320 * np.cos(np.radians(48.86))
SLOW_DAYS = 14  # avant et après
SEASON_WIDTHS = (2, 4, 7, 14)  # lissages essayés pour la tendance de saison, en jours


def parse_day(text: str) -> date:
    if "/" in text:
        day, month, year = map(int, text.split("/"))
        return date(year + 2000 if year < 100 else year, month, day)
    return date.fromisoformat(text[:10])


def read_year(year: int) -> dict:
    """{(station, jour): entrées}, sans les forfaits scolaires et étudiants (Imagine R)."""
    counts, days = defaultdict(int), {}
    with zipfile.ZipFile(CACHE / FOLDER / f"{year}.zip") as archive:
        for name in archive.namelist():
            if "NB" not in name.upper() or name.endswith("/"):
                continue
            content = archive.read(name)
            encoding = "utf-16" if content.startswith(b"\xff\xfe") else "latin-1"
            lines = io.StringIO(content.decode(encoding))
            next(lines)
            for line in lines:
                cells = line.rstrip("\r\n").split("\t")
                if len(cells) < 8 or "MAGINE" in cells[6].upper():
                    continue
                try:
                    station = int(float(cells[5]))
                    count = int(cells[7].replace("\xa0", "").replace(" ", "") or 0)
                except ValueError:
                    continue  # station inconnue, ou « moins de 5 »
                if cells[0] not in days:
                    days[cells[0]] = parse_day(cells[0])
                counts[station, days[cells[0]]] += count
    return dict(counts)


def density(places: np.ndarray, lat: float, lon: float) -> float:
    distance = np.hypot((places[:, 0] - lat) * METERS_LAT, (places[:, 1] - lon) * METERS_LON)
    return (np.where(distance < 900, np.exp(-((distance / 300) ** 2) / 2), 0) * places[:, 2]).sum()


def share_of(around: np.ndarray, usual: np.ndarray, overall: float) -> np.ndarray:
    """Part de ces lieux dans le trafic de chaque station : elle dépend aussi du trafic total."""
    return np.minimum(around / usual * overall * usual.sum() / around.sum(), 0.6)


def daily_effects(year: int, counts: dict, around: dict, holidays: list) -> dict:
    """{jour: (autres trajets, achats)}, où 1 est un mardi ou un jeudi scolaire ordinaire."""
    days = [date(year, 1, 1) + timedelta(i) for i in range((date(year + 1, 1, 1) - date(year, 1, 1)).days)]
    keys = [s for s in around if any((s, d) in counts for d in days[::30])]
    entries = np.array([[counts.get((s, d), 0) for d in days] for s in keys], float)
    ordinary = [
        d >= CALENDAR_START and d.weekday() in (1, 3) and day_kind(d, holidays) == "week" for d in days
    ]
    usual = np.median(entries[:, ordinary], axis=1)
    kept = usual > 800
    entries, usual = entries[kept], usual[kept]
    shops, offices = np.array([around[s] for s in np.array(keys)[kept]]).T
    shopping = share_of(shops, usual, SHOPPING_SHARE)
    office = share_of(offices, usual, OFFICE_SHARE)
    parts = np.c_[1 - shopping - office, shopping, office]
    ratios, result = entries / usual[:, None], {}
    for j, day in enumerate(days):
        valid = (ratios[:, j] > 0.15) & (ratios[:, j] < 4)  # station fermée ou en travaux
        if day < CALENDAR_START or STRIKE[0] <= day <= STRIKE[1] or valid.sum() < 100:
            continue
        weight = np.sqrt(usual[valid])
        effects = np.linalg.lstsq(parts[valid] * weight[:, None], ratios[valid, j] * weight, rcond=None)[0]
        others = np.average(parts[:, [0, 2]] @ effects[[0, 2]] / (1 - shopping), weights=usual)
        result[day] = np.maximum([others, effects[1]], 0.05)
    return result


def remove_slow(effects: dict, holidays: list) -> dict:
    """Retire les variations lentes communes à tous les trajets : Paris se vide l'été, pas ici."""
    result = {}
    for day, values in effects.items():
        near = [
            effects[d][0]
            for d in (day + timedelta(i) for i in range(-SLOW_DAYS, SLOW_DAYS + 1))
            if d in effects and d.weekday() < 5 and d not in public_holidays(d.year)
        ]
        result[day] = values / np.median(near) if near else values
    return result


def day_of_year(day: date) -> int:
    return (date(2024, day.month, day.day) - date(2024, 1, 1)).days


def calendar(effects: dict, holidays: list, width: float) -> tuple:
    """Sépare le type de jour, la tendance de saison et ce qui est propre à une date."""
    days = list(effects)
    values = np.log([effects[d] for d in days])
    kinds = np.array([day_kind(d, holidays) for d in days])
    years = np.array([d.year for d in days])
    position = np.array([day_of_year(d) for d in days])
    gap = np.abs(np.arange(366)[:, None] - position)
    near = np.exp(-((np.minimum(gap, 366 - gap) / width) ** 2) / 2)
    near /= near.sum(axis=1, keepdims=True)
    trend, typical = np.zeros((366, 2)), {}
    for _ in range(30):  # chacun est estimé une fois l'autre retiré, jusqu'à l'équilibre
        rest = values - trend[position]
        for key in {*zip(years, kinds)}:
            mine = (years == key[0]) & (kinds == key[1])
            typical[key] = np.median(rest[mine], axis=0)
        rest = values - np.array([typical[key] for key in zip(years, kinds)])
        trend = near @ np.clip(rest, -0.7, 0.7)  # un jour férié ne doit pas creuser ses voisins
        trend -= trend.mean(axis=0)
    rest = values - trend[position] - np.array([typical[key] for key in zip(years, kinds)])
    by_date = {p: rest[position == p] for p in range(366) if (position == p).sum() >= 3}
    # L'écart propre à une date ne compte que s'il revient d'une année à l'autre (James-Stein).
    means = {p: np.median(v, axis=0) for p, v in by_date.items()}
    noise = np.mean([v.var(axis=0, ddof=1) for v in by_date.values()], axis=0)
    size = np.mean([len(v) for v in by_date.values()])
    signal = np.maximum(np.var(list(means.values()), axis=0) - noise / size, 1e-6)
    seasonal = {}
    for p in range(366):
        own = means[p] * signal / (signal + noise / len(by_date[p])) if p in means else 0
        seasonal[f"{date(2024, 1, 1) + timedelta(p):%m-%d}"] = trend[p] + own
    names = {kind for _, kind in typical}
    kinds = {n: np.median([v for (_, kind), v in typical.items() if kind == n], axis=0) for n in names}
    return kinds, seasonal


def validate(effects: dict, holidays: list) -> float:
    """Chaque année est prédite par les autres ; renvoie le lissage le plus juste."""
    errors = defaultdict(lambda: defaultdict(list))
    for year in sorted({d.year for d in effects}):
        known = {d: v for d, v in effects.items() if d.year != year}
        for width in SEASON_WIDTHS:
            kinds, dates = calendar(known, holidays, width)
            for day, values in effects.items():
                if day.year != year:
                    continue
                error = np.log(values) - kinds[day_kind(day, holidays)]
                errors[width]["année"].append(np.abs(error - dates[f"{day:%m-%d}"]))
                errors["sans"]["année"].append(np.abs(error))
                if day.month == 12:
                    errors[width]["décembre"].append(np.abs(error - dates[f"{day:%m-%d}"]))
                    errors["sans"]["décembre"].append(np.abs(error))
    for width, periods in errors.items():
        print(f"lissage {width} :", ", ".join(
            f"{p} autres {np.mean(v, axis=0)[0]:.1%} achats {np.mean(v, axis=0)[1]:.1%}"
            for p, v in periods.items()))
    return min(SEASON_WIDTHS, key=lambda w: np.mean(errors[w]["année"]))


def main():
    folder = CACHE / FOLDER
    with httpx.Client(timeout=120, headers={"User-Agent": "transit-research/1.0"}) as client:
        years = fetch(client, f"{FOLDER}/annees.json", f"{IDFM}/histo-validations-reseau-ferre/records?limit=20")
        for r in json.loads(years)["results"]:
            if int(r["annee"]) in YEARS:
                fetch(client, f"{FOLDER}/{r['annee']}.zip", r["reseau_ferre"]["url"])
        places = fetch(
            client,
            f"{FOLDER}/gares.json",
            f"{IDFM}/emplacement-des-gares-idf/exports/json?select=id_ref_zdc,nom_zdc,geo_point_2d,mode",
        )
        city = fetch(
            client,
            f"{FOLDER}/lieux.json",
            "https://overpass-api.de/api/interpreter",
            data={"data": PLACES.format(*BOX)},
        )
        school = fetch(
            client,
            f"{FOLDER}/ecole.json",
            "https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/"
            "fr-en-calendrier-scolaire/records",
            params={
                "where": "location='Paris' and end_date>='2015-12-01' and start_date<'2025-06-01'",
                "limit": 100,
            },
        )
    holidays = [
        tuple(datetime.fromisoformat(r[k]).astimezone(PARIS).date() for k in ("start_date", "end_date"))
        for r in json.loads(school)["results"]
        if r["population"] != "Enseignants"
    ]
    south, west, north, east = BOX
    stations = {
        int(r["id_ref_zdc"]): (r["geo_point_2d"]["lat"], r["geo_point_2d"]["lon"])
        for r in json.loads(places)
        if r["id_ref_zdc"]
    }
    margin = 0.008  # les commerces hors du cadre manqueraient aux stations du bord
    stations = {
        s: (lat, lon)
        for s, (lat, lon) in stations.items()
        if south + margin < lat < north - margin and west + margin < lon < east - margin
    }
    shops, offices = [], []
    for item in json.loads(city)["elements"]:
        tags, box = item.get("tags", {}), item.get("bounds")
        if box:
            lat = (box["minlat"] + box["maxlat"]) / 2
            lon = (box["minlon"] + box["maxlon"]) / 2
            height = (box["maxlat"] - box["minlat"]) * METERS_LAT
            area = height * (box["maxlon"] - box["minlon"]) * METERS_LON
        elif "lat" in item:
            lat, lon, area = item["lat"], item["lon"], 0
        else:
            continue
        if weight := shop_weight(tags, area):
            shops.append((lat, lon, weight))
        if "office" in tags:
            offices.append((lat, lon, 1))
    around = {
        s: [density(np.array(p), *place) for p in (shops, offices)] for s, place in stations.items()
    }

    effects = {}
    with ProcessPoolExecutor(3) as pool:
        for year, counts in zip(YEARS, pool.map(read_year, YEARS)):
            effects |= daily_effects(year, counts, around, holidays)
    effects = remove_slow(effects, holidays)
    width = validate(effects, holidays)
    print("Lissage retenu :", width, "jours")
    kinds, dates = calendar(effects, holidays, width)
    rounded = lambda table: {k: [round(float(x), 2) for x in np.exp(v)] for k, v in sorted(table.items())}
    data = {"kinds": rounded(kinds), "dates": rounded(dates)}
    SEASON.write_text(json.dumps(data, separators=(",", ":")).replace("],", "],\n") + "\n")
    print(data["kinds"])
    for key in ("06-21", "07-14", "11-29", "12-14", "12-20", "12-22", "12-23", "12-24", "12-27", "12-31", "01-15", "05-20", "08-10"):
        print(key, data["dates"].get(key))


if __name__ == "__main__":
    main()
