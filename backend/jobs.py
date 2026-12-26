"""Tâches de contexte du collecteur : trains SNCF, météo et événements publics."""

import asyncio
import json
import logging
import os
import time
from dataclasses import asdict
from datetime import date
from pathlib import Path

import httpx

from . import context as ctx
from . import events as ev
from . import realtime
from .crowding import CANCELED
from .ridership import PURPOSES, service_time, station_key

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
AGENT = {"User-Agent": "transit-research/1.0"}  # Wikidata refuse les clients sans nom

FAIRS_MAX_AGE_S = 24 * 3600
MATCHES_MAX_AGE_S = 24 * 3600
SNCF_MAX_AGE_S = 24 * 3600
SPORT_PAUSE_S = 2.5  # l'accès gratuit est limité à 30 demandes par minute
VENUES_MAX_AGE_S = 30 * 86400  # salles et stades changent rarement

log = logging.getLogger(__name__)


async def fetch(client: httpx.AsyncClient, url: str, **kwargs) -> bytes:
    """Télécharge une ressource externe (timeout 60 s par défaut)."""
    kwargs.setdefault("timeout", 60)
    response = await client.get(url, **kwargs)
    response.raise_for_status()
    return response.content


def _is_fresh(path: Path, max_age_s: float, now: float) -> bool:
    if not path.exists() or max_age_s <= 0:
        return False
    age = now - path.stat().st_mtime
    return 0 <= age < max_age_s


def _atomic_write(path: Path, content: bytes, now: float) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_suffix(path.suffix + ".part")
    partial.write_bytes(content)
    os.utime(partial, (now, now))
    partial.replace(path)


async def stored(path: Path, max_age_s: float, build, *, clock=time.time):
    """Résultat JSON gardé sur disque ; l'ancien sert encore si la source est en panne."""
    now = clock()
    if not _is_fresh(path, max_age_s, now):
        try:
            value = await build()
            encoded = json.dumps(value, ensure_ascii=False).encode("utf-8")
            _atomic_write(path, encoded, clock())
        except Exception as error:
            if not path.exists():
                raise
            log.warning("Source indisponible, copie locale de %s utilisée : %r", path.name, error)
    return json.loads(path.read_text(encoding="utf-8"))


async def stored_bytes(path: Path, max_age_s: float, build, *, clock=time.time) -> bytes:
    """Fichier binaire gardé sur disque ; l'ancien sert encore si la source est en panne."""
    now = clock()
    if not _is_fresh(path, max_age_s, now):
        try:
            content = await build()
            _atomic_write(path, content, clock())
        except Exception as error:
            if not path.exists():
                raise
            log.warning("Source indisponible, copie locale de %s utilisée : %r", path.name, error)
    return path.read_bytes()


async def fetch_venues(client: httpx.AsyncClient) -> list:
    """Salles et stades depuis Wikidata, complétés par leur emprise au sol (IGN)."""
    venues = ev.parse_venues(
        await fetch(client, ev.WIKIDATA_URL, params={"query": ev.VENUES_QUERY, "format": "json"})
    )
    halls = [v for v in venues if ev.keywords(v.name)]
    limit = asyncio.Semaphore(4)

    async def area(venue):
        async with limit:
            try:
                content = await fetch(client, ev.BUILDINGS_URL, params=ev.footprint_params(venue))
                return ev.parse_footprint(content)
            except (httpx.HTTPError, ValueError, KeyError):
                return None

    areas = await asyncio.gather(*map(area, halls))
    if areas.count(None) > len(areas) / 4:
        raise RuntimeError("Emprises des bâtiments incomplètes")  # à retenter plutôt qu'à garder
    return [asdict(v) for v in ev.size_venues(venues, {v.name: a for v, a in zip(halls, areas)})]


async def fetch_fairs(client: httpx.AsyncClient, data_dir: Path = DATA) -> list:
    """Le fichier régional pèse 50 Mo : on n'en garde que les marchés et salons proches."""
    raw = data_dir / "tourisme.csv"
    raw.parent.mkdir(parents=True, exist_ok=True)
    try:
        async with client.stream("GET", ev.TOURISM_URL, timeout=120) as response:
            response.raise_for_status()
            with raw.open("wb") as file:
                async for chunk in response.aiter_bytes():
                    file.write(chunk)
        return await asyncio.to_thread(ev.read_tourism, raw)
    finally:
        raw.unlink(missing_ok=True)


async def fetch_shows(client: httpx.AsyncClient, venues: list, stations: list, now: float) -> list:
    """Spectacles à venir depuis OpenAgenda."""
    content = await fetch(client, ev.AGENDA_URL, params=ev.agenda_params(now))
    return ev.parse_agenda(content, venues, stations)


async def fetch_matches(
    client: httpx.AsyncClient, path: Path, *, sleep=asyncio.sleep
) -> list:
    """Prochains matchs à domicile, avec leur stade ; ceux du jour restent jusqu'au lendemain."""

    async def ask(page, **params):
        await sleep(SPORT_PAUSE_S)
        return await fetch(client, f"{ev.SPORT_URL}{page}.php", params=params)

    teams = {
        team
        for club in ev.CLUBS
        for team in ev.parse_teams(await ask("searchteams", t=club))
    }
    grounds, rows = {}, {}
    if path.exists():
        rows = {
            r["match"]["idEvent"]: r
            for r in json.loads(path.read_text(encoding="utf-8"))
            if ev.recent(r["match"])
        }
    for team in sorted(teams):
        for match in ev.parse_matches(await ask("eventsnext", id=team), team):
            place = match["idVenue"]
            if place not in grounds:
                ground = ev.parse_ground(await ask("lookupvenue", id=place))
                grounds[place] = ground and asdict(ground)
            if grounds[place]:
                rows[match["idEvent"]] = {"match": match, "ground": grounds[place]}
    return list(rows.values())


def load_venue(row: dict) -> ev.Venue:
    return ev.Venue(**{**row, "aliases": tuple(row["aliases"])})


def tram_stations(network, ridership) -> list:
    """Stations de tram connues du modèle de demande : [(clé, lat, lon)]."""
    served = {s for trips in ridership.trips.values() for t in trips for s in t[:2]}
    return [
        (station_key(s.name), s.lat, s.lon)
        for s in network.stations.values()
        if station_key(s.name) in served
        and any(network.lines[i].mode == "tram" for i in s.line_ids)
    ]


def conditions(ridership, context, now: float) -> dict:
    """Particularités du moment, pour nommer ce qui modifie l'affluence."""
    day = service_time(now)[0]
    return {
        "day": ridership.day_name(day),
        # Hausse ou baisse de chaque motif propre à cette date, en pourcentage.
        "season": {
            purpose: round(100 * (factor - 1))
            for purpose, factor in zip(PURPOSES, ridership.season_factors(day))
        },
        "weather": context.weather_reason(now),
    }


async def load_sncf_schedule(
    client: httpx.AsyncClient,
    today: date,
    *,
    data_dir: Path = DATA,
    max_age_s: float = SNCF_MAX_AGE_S,
    clock=time.time,
) -> list:
    """Horaires SNCF du jour, avec copie locale dans data/sncf.zip."""
    content = await stored_bytes(
        data_dir / "sncf.zip",
        max_age_s,
        lambda: fetch(client, ctx.SNCF_GTFS_URL),
        clock=clock,
    )
    parsed = await asyncio.to_thread(ctx.parse_trains, content, [today])
    return parsed[today]


async def apply_sncf_delays(client: httpx.AsyncClient, scheduled: list) -> list:
    """Applique les retards temps réel SNCF aux trains prévus du jour."""
    feed = realtime.parse_feed(await fetch(client, ctx.SNCF_UPDATES_URL))
    return ctx.apply_delays(scheduled, feed, CANCELED)


async def fetch_weather(client: httpx.AsyncClient) -> dict:
    """Prévisions météo horaires pour Montpellier."""
    content = await fetch(client, ctx.WEATHER_URL, params=ctx.WEATHER_PARAMS)
    return ctx.parse_weather(content)


async def load_venues(
    client: httpx.AsyncClient,
    *,
    data_dir: Path = DATA,
    max_age_s: float = VENUES_MAX_AGE_S,
    clock=time.time,
) -> list[ev.Venue]:
    """Lieux de spectacles et stades, mis en cache 30 jours sur disque."""
    rows = await stored(
        data_dir / "lieux.json",
        max_age_s,
        lambda: fetch_venues(client),
        clock=clock,
    )
    return [load_venue(row) for row in rows]


async def load_matches(
    client: httpx.AsyncClient,
    venues: list,
    stations: list,
    *,
    data_dir: Path = DATA,
    max_age_s: float = MATCHES_MAX_AGE_S,
    clock=time.time,
    sleep=asyncio.sleep,
) -> list:
    """Matchs à domicile convertis en événements, avec copie locale."""
    path = data_dir / "matchs.json"
    rows = await stored(
        path,
        max_age_s,
        lambda: fetch_matches(client, path, sleep=sleep),
        clock=clock,
    )
    events = [ev.match_event(r["match"], load_venue(r["ground"]), venues, stations) for r in rows]
    return [e for e in events if e]


async def load_fairs(
    client: httpx.AsyncClient,
    stations: list,
    today: date,
    *,
    data_dir: Path = DATA,
    max_age_s: float = FAIRS_MAX_AGE_S,
    clock=time.time,
) -> list:
    """Marchés et salons du jour, avec copie locale."""
    rows = await stored(
        data_dir / "marches.json",
        max_age_s,
        lambda: fetch_fairs(client, data_dir),
        clock=clock,
    )
    return ev.fairs(rows, stations, today)
