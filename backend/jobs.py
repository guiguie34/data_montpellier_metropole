"""Tâches de contexte du collecteur : trains SNCF, météo et événements publics."""

import asyncio
import json
import logging
import os
import tempfile
import time
from dataclasses import asdict, dataclass
from datetime import date, datetime, timezone
from pathlib import Path

import httpx

from . import context as ctx
from . import db
from . import events as ev
from . import realtime
from .download import MAX_TOURISM_BYTES, download
from .crowding import CANCELED
from .parameters import DEFAULTS, Parameters
from .ridership import PURPOSES, service_time, station_key
from .tam import retry_after

AGENT = {"User-Agent": "transit-research/1.0"}  # Wikidata refuse les clients sans nom

WEATHER_MAX_AGE_S = 3600
SHOWS_MAX_AGE_S = 6 * 3600
FAIRS_MAX_AGE_S = 24 * 3600
MATCHES_MAX_AGE_S = 24 * 3600
SNCF_MAX_AGE_S = 24 * 3600
SPORT_PAUSE_S = 2.5  # l'accès gratuit est limité à 30 demandes par minute
SPORT_WAIT_S = 60  # sans Retry-After ; au plus le double
SPORT_WAITS = 5  # attentes acceptées pour un même relevé
VENUES_MAX_AGE_S = 30 * 86400  # salles et stades changent rarement

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Stored:
    """Résultat d'une lecture dans `documents` (ou cache mémoire si base en panne)."""

    value: object
    fetched_at: float
    downloaded: bool = False
    error: BaseException | None = None
    persisted: bool = True


def _utc(timestamp: float) -> datetime:
    return datetime.fromtimestamp(timestamp, timezone.utc)


def _json_bytes(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


async def fetch(client: httpx.AsyncClient, url: str, **kwargs) -> bytes:
    """Télécharge une ressource externe (timeout 60 s par défaut)."""
    kwargs.setdefault("timeout", 60)
    response, content = await download(client, url, **kwargs)
    response.raise_for_status()
    return content


async def _read_stored(
    pool, name: str, cache: dict[str, tuple[bytes, float]] | None
) -> tuple[bytes, float] | None:
    """Lit la version la plus récente connue dans `cache` et PostgreSQL `documents`."""
    cached = cache.get(name) if cache is not None else None
    if pool is not None:
        try:
            info = await db.load_document_info(pool, name)
        except db.DB_ERRORS as error:
            log.warning("Lecture document %s impossible : %r", name, error)
            info = None
        if info is not None:
            body, _, fetched_at = info
            ts = fetched_at.timestamp()
            if cached is None or ts >= cached[1]:
                cached = (body, ts)
                if cache is not None:
                    cache[name] = cached
    return cached


async def stored_bytes(
    pool,
    name: str,
    max_age_s: float,
    build,
    *,
    clock=time.time,
    cache: dict[str, tuple[bytes, float]] | None = None,
) -> Stored:
    """Document binaire gardé dans `documents` ; l'ancien sert encore si la source est en panne."""
    now = clock()
    cached = await _read_stored(pool, name, cache)
    if cached is not None and max_age_s > 0 and 0 <= (now - cached[1]) < max_age_s:
        return Stored(cached[0], cached[1], downloaded=False, error=None, persisted=True)

    try:
        content = await build()
    except Exception as error:
        if cached is not None:
            log.warning("Source indisponible, copie stockée de %s utilisée : %r", name, error)
            return Stored(cached[0], cached[1], downloaded=False, error=error, persisted=True)
        raise

    fetched_at = clock()
    if cache is not None:
        cache[name] = (content, fetched_at)
    persisted = False
    if pool is not None:
        try:
            await db.save_document(pool, name, content, None, _utc(fetched_at))
            persisted = True
        except db.DB_ERRORS as error:
            log.warning("Sauvegarde document %s impossible : %r", name, error)
    return Stored(content, fetched_at, downloaded=True, error=None, persisted=persisted)


async def stored(
    pool,
    name: str,
    max_age_s: float,
    build,
    *,
    clock=time.time,
    cache: dict[str, tuple[bytes, float]] | None = None,
) -> Stored:
    """Document JSON gardé dans `documents` ; l'ancien sert encore si la source est en panne."""

    async def encode() -> bytes:
        return _json_bytes(await build())

    res = await stored_bytes(pool, name, max_age_s, encode, clock=clock, cache=cache)
    return Stored(
        json.loads(res.value.decode("utf-8")),
        res.fetched_at,
        downloaded=res.downloaded,
        error=res.error,
        persisted=res.persisted,
    )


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


async def fetch_fairs(client: httpx.AsyncClient) -> list:
    """Le fichier régional pèse 50 Mo : on passe par un fichier temporaire toujours supprimé."""
    fd, tmp_name = tempfile.mkstemp(prefix="tourisme_", suffix=".csv")
    raw = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as file:
            fd = -1
            response, _ = await download(
                client, ev.TOURISM_URL, max_bytes=MAX_TOURISM_BYTES, total_s=600, write=file.write, timeout=120
            )
        response.raise_for_status()
        return await asyncio.to_thread(ev.read_tourism, raw)
    finally:
        if fd != -1:
            os.close(fd)
        raw.unlink(missing_ok=True)


async def fetch_shows_raw(client: httpx.AsyncClient, now: float) -> dict:
    """Réponse JSON OpenAgenda filtrée sur les spectacles à venir."""
    content = await fetch(client, ev.AGENDA_URL, params=ev.agenda_params(now))
    data = json.loads(content)
    results = data["results"]
    if not isinstance(results, list):
        raise ValueError("Réponse OpenAgenda invalide")
    return {"results": ev.valid_shows(results)}


async def fetch_weather_raw(client: httpx.AsyncClient, params: Parameters | None = None) -> dict:
    """Réponse JSON Open-Meteo validée avant stockage."""
    content = await fetch(client, ctx.WEATHER_URL, params=ctx.WEATHER_PARAMS)
    ctx.parse_weather(content, params=(DEFAULTS if params is None else params).context)
    ctx.weather_rows(content)
    data = json.loads(content)
    return {"hourly": data["hourly"]}


async def fetch_matches(
    client: httpx.AsyncClient,
    previous: list = (),
    *,
    clubs: tuple[str, ...] | None = None,
    sleep=asyncio.sleep,
    clock=time.time,
) -> list:
    """Prochains matchs à domicile, avec leur stade ; ceux du jour restent jusqu'au lendemain."""

    waits = 0

    async def ask(page, **params):
        nonlocal waits
        await sleep(SPORT_PAUSE_S)
        while True:
            try:
                return await fetch(client, f"{ev.SPORT_URL}{page}.php", params=params)
            except httpx.HTTPStatusError as error:
                if error.response.status_code != 429 or waits == SPORT_WAITS:
                    raise
                waits += 1
                wait = retry_after(error.response.headers.get("Retry-After"), clock()) or SPORT_WAIT_S
                await sleep(min(wait, 2 * SPORT_WAIT_S) + 1)

    club_names = DEFAULTS.clubs if clubs is None else clubs
    teams = {
        team
        for club in club_names
        for team in ev.parse_teams(await ask("searchteams", t=club))
    }
    grounds = {}
    rows = {
        r["match"]["idEvent"]: r
        for r in previous
        if ev.expected(r["match"], clock())
    }
    for team in sorted(teams):
        for match in ev.parse_matches(await ask("eventsnext", id=team), team):
            if not ev.expected(match, clock()):
                log.warning("Match à une date impossible ignoré : %r", match["strTimestamp"])
                continue
            place = match["idVenue"]
            if place not in grounds:
                content = await ask("lookupvenue", id=place)
                try:
                    ground = ev.parse_ground(content)
                except ev.BAD_RECORD as error:
                    log.warning("Stade illisible ignoré : %r", error)
                    ground = None
                grounds[place] = ground and asdict(ground)
            if grounds[place]:
                rows[match["idEvent"]] = {"match": match, "ground": grounds[place]}
    return list(rows.values())


def load_venue(row: dict) -> ev.Venue:
    return ev.Venue(**{**row, "aliases": tuple(row["aliases"])})


def match_events(rows: list, venues: list, stations: list, now: float, params=None) -> list:
    """Événements des matchs enregistrés ; un match illisible est ignoré, sans perdre les autres."""
    events = []
    for row in rows:
        try:
            if ev.expected(row["match"], now):
                events.append(ev.match_event(row["match"], load_venue(row["ground"]), venues, stations, params=params))
        except ev.BAD_RECORD as error:
            log.warning("Match illisible ignoré : %r", error)
    return [e for e in events if e]


def tram_stations(network, ridership) -> list:
    """Stations de tram connues du modèle de demande : [(clé, lat, lon)]."""
    served = {s for trips in ridership.trips.values() for t in trips for s in t[:2]}
    return [
        (station_key(s.name), s.lat, s.lon)
        for s in network.stations.values()
        if station_key(s.name) in served
        and any(network.lines[i].mode == "tram" for i in s.line_ids)
    ]


def conditions(ridership, context, now: float, params: Parameters | None = None) -> dict:
    """Particularités du moment, pour nommer ce qui modifie l'affluence."""
    r_params = (DEFAULTS if params is None else params).ridership
    day = service_time(now)[0]
    return {
        "day": ridership.day_name(day),
        # Hausse ou baisse de chaque motif propre à cette date, en pourcentage.
        "season": {
            purpose: round(100 * (factor - 1))
            for purpose, factor in zip(PURPOSES, ridership.season_factors(day, params=r_params))
        },
        "weather": context.weather_reason(now),
    }


async def load_sncf_schedule(
    pool,
    client: httpx.AsyncClient,
    today: date,
    *,
    max_age_s: float = SNCF_MAX_AGE_S,
    clock=time.time,
    cache: dict[str, tuple[bytes, float]] | None = None,
    params: Parameters | None = None,
) -> tuple[list, Stored]:
    """Horaires SNCF du jour, avec copie dans `documents` (`sncf.zip`)."""
    parsed_new: list | None = None

    async def build() -> bytes:
        nonlocal parsed_new
        content = await fetch(client, ctx.SNCF_GTFS_URL)
        parsed_new = (await asyncio.to_thread(ctx.parse_trains, content, [today], params))[today]
        return content

    res = await stored_bytes(pool, "sncf.zip", max_age_s, build, clock=clock, cache=cache)
    if parsed_new is not None and res.downloaded:
        return parsed_new, res
    parsed = await asyncio.to_thread(ctx.parse_trains, res.value, [today], params)
    return parsed[today], res


async def fetch_sncf_delays(client: httpx.AsyncClient):
    """Télécharge et décode le flux GTFS-RT des retards SNCF."""
    return realtime.parse_feed(await fetch(client, ctx.SNCF_UPDATES_URL))


async def apply_sncf_delays(client: httpx.AsyncClient, scheduled: list) -> list:
    """Applique les retards temps réel SNCF aux trains prévus du jour."""
    feed = await fetch_sncf_delays(client)
    return ctx.apply_delays(scheduled, feed, CANCELED)


async def load_weather(
    pool,
    client: httpx.AsyncClient,
    *,
    max_age_s: float = WEATHER_MAX_AGE_S,
    clock=time.time,
    cache: dict[str, tuple[bytes, float]] | None = None,
    params: Parameters | None = None,
) -> tuple[dict, list, Stored]:
    """Prévisions météo horaires pour Montpellier, avec copie dans `documents` (`meteo`)."""
    active = DEFAULTS if params is None else params
    res = await stored(
        pool,
        "meteo",
        max_age_s,
        lambda: fetch_weather_raw(client, params=active),
        clock=clock,
        cache=cache,
    )
    raw = _json_bytes(res.value)
    return ctx.parse_weather(raw, params=active.context), ctx.weather_rows(raw), res


async def load_venues(
    pool,
    client: httpx.AsyncClient,
    *,
    max_age_s: float = VENUES_MAX_AGE_S,
    clock=time.time,
    cache: dict[str, tuple[bytes, float]] | None = None,
) -> tuple[list[ev.Venue], Stored]:
    """Lieux de spectacles et stades, mis en cache 30 jours dans `documents` (`lieux`)."""
    res = await stored(
        pool,
        "lieux",
        max_age_s,
        lambda: fetch_venues(client),
        clock=clock,
        cache=cache,
    )
    return [load_venue(row) for row in res.value], res


async def load_shows(
    pool,
    client: httpx.AsyncClient,
    venues: list,
    stations: list,
    *,
    max_age_s: float = SHOWS_MAX_AGE_S,
    clock=time.time,
    cache: dict[str, tuple[bytes, float]] | None = None,
    params: Parameters | None = None,
) -> tuple[list[ev.Event], Stored]:
    """Spectacles OpenAgenda, avec copie dans `documents` (`spectacles`)."""
    active = DEFAULTS if params is None else params
    res = await stored(
        pool,
        "spectacles",
        max_age_s,
        lambda: fetch_shows_raw(client, clock()),
        clock=clock,
        cache=cache,
    )
    raw = _json_bytes(res.value)
    return ev.parse_agenda(raw, venues, stations, clock(), params=active.events), res


async def load_matches(
    pool,
    client: httpx.AsyncClient,
    venues: list,
    stations: list,
    *,
    max_age_s: float = MATCHES_MAX_AGE_S,
    clock=time.time,
    sleep=asyncio.sleep,
    cache: dict[str, tuple[bytes, float]] | None = None,
    params: Parameters | None = None,
) -> tuple[list[ev.Event], Stored]:
    """Matchs à domicile convertis en événements, avec copie dans `documents` (`matchs`)."""
    active = DEFAULTS if params is None else params

    async def build() -> list:
        prev = await _read_stored(pool, "matchs", cache)
        previous = json.loads(prev[0].decode("utf-8")) if prev is not None else []
        return await fetch_matches(client, previous, clubs=active.clubs, sleep=sleep, clock=clock)

    res = await stored(pool, "matchs", max_age_s, build, clock=clock, cache=cache)
    return match_events(res.value, venues, stations, clock(), active.events), res


async def load_fairs(
    pool,
    client: httpx.AsyncClient,
    stations: list,
    today: date,
    *,
    max_age_s: float = FAIRS_MAX_AGE_S,
    clock=time.time,
    cache: dict[str, tuple[bytes, float]] | None = None,
    params: Parameters | None = None,
) -> tuple[list[ev.Event], Stored]:
    """Marchés et salons du jour, avec copie dans `documents` (`marches`)."""
    active = DEFAULTS if params is None else params
    res = await stored(
        pool,
        "marches",
        max_age_s,
        lambda: fetch_fairs(client),
        clock=clock,
        cache=cache,
    )
    return ev.fairs(res.value, stations, today, params=active.events), res
