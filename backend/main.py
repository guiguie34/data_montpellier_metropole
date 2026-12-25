import asyncio
import json
import logging
import time
from contextlib import asynccontextmanager
from dataclasses import asdict
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import context as ctx
from . import events as ev
from . import realtime, sources
from .crowding import CANCELED, Crowding
from .fleet import model_of
from .gtfs import Network, load_network
from .relief import relief
from .ridership import PURPOSES, Demand, load_ridership, service_time, station_key
from .timetable import timetable

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
AGENT = {"User-Agent": "transit-research/1.0"}  # Wikidata refuse les clients sans nom
NETWORK_REFRESH_S = 6 * 3600
TRAINS_REFRESH_S = 120
EVENTS_REFRESH_S = 3 * 3600
FAIRS_MAX_AGE_S = 12 * 3600  # publié chaque nuit
MATCHES_MAX_AGE_S = 6 * 3600
SPORT_PAUSE_S = 2.5  # l'accès gratuit est limité à 30 demandes par minute
VENUES_MAX_AGE_S = 30 * 86400  # salles et stades changent rarement
WEATHER_REFRESH_S = 1800
CROWDING_MAX_AGE_S = 30
VEHICLES_CACHE_S = 3  # les trajectoires sont calculées une fois pour tous les visiteurs

log = logging.getLogger("uvicorn.error")


async def fetch_network(client) -> Network:
    gtfs = await sources.download(client, sources.GTFS_URL, DATA / "gtfs.zip")
    tracks = []
    for name, url in (
        ("tram", sources.TRAM_TRACKS_URL),
        ("bus", sources.BUS_TRACKS_URL),
        ("bustram", sources.BUSTRAM_TRACKS_URL),
    ):
        try:
            tracks.append(await sources.download(client, url, DATA / f"{name}.json"))
        except httpx.HTTPError:
            tracks.append(None)  # ces lignes seront tracées d'arrêt en arrêt
    return await asyncio.to_thread(load_network, gtfs, *tracks)


async def refresh_network(app):
    while True:
        await asyncio.sleep(NETWORK_REFRESH_S)
        try:
            app.state.network = await fetch_network(app.state.client)
        except Exception:
            log.exception("Mise à jour du réseau impossible, version précédente conservée")


async def fetch(client, url, **kwargs) -> bytes:
    response = await client.get(url, timeout=60, **kwargs)
    response.raise_for_status()
    return response.content


async def refresh_trains(app):
    """Horaires SNCF une fois par jour de service, retards toutes les deux minutes."""
    client, today = app.state.client, service_time(time.time())[0]
    if today not in app.state.trains:
        content = await fetch(client, ctx.SNCF_GTFS_URL)
        app.state.trains = await asyncio.to_thread(ctx.parse_trains, content, [today])
    trains = app.state.trains[today]
    try:
        feed = realtime.parse_feed(await fetch(client, ctx.SNCF_UPDATES_URL))
        trains = ctx.apply_delays(trains, feed, CANCELED)
    except Exception as error:
        log.warning("Retards SNCF indisponibles, horaires prévus utilisés : %r", error)
    await asyncio.to_thread(app.state.context.set_trains, trains, today)


async def stored(path: Path, max_age_s: float, build):
    """Résultat gardé sur disque ; l'ancien sert encore si la source est en panne."""
    fresh = path.exists() and time.time() - path.stat().st_mtime < max_age_s
    if not fresh:
        try:
            value = await build()
            path.parent.mkdir(parents=True, exist_ok=True)
            partial = path.with_suffix(".part")
            partial.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
            partial.replace(path)
        except Exception as error:
            if not path.exists():
                raise
            log.warning("Source indisponible, copie locale de %s utilisée : %r", path.name, error)
    return json.loads(path.read_text(encoding="utf-8"))


async def fetch_venues(client) -> list:
    venues = ev.parse_venues(
        await fetch(client, ev.WIKIDATA_URL, params={"query": ev.VENUES_QUERY, "format": "json"})
    )
    halls = [v for v in venues if ev.keywords(v.name)]
    limit = asyncio.Semaphore(4)

    async def area(venue):
        async with limit:
            try:
                return ev.parse_footprint(await fetch(client, ev.BUILDINGS_URL, params=ev.footprint_params(venue)))
            except (httpx.HTTPError, ValueError, KeyError):
                return None

    areas = await asyncio.gather(*map(area, halls))
    if areas.count(None) > len(areas) / 4:
        raise RuntimeError("Emprises des bâtiments incomplètes")  # à retenter plutôt qu'à garder
    return [asdict(v) for v in ev.size_venues(venues, {v.name: a for v, a in zip(halls, areas)})]


async def fetch_fairs(client) -> list:
    """Le fichier régional pèse 50 Mo : on n'en garde que les marchés et salons proches."""
    raw = DATA / "tourisme.csv"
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


async def fetch_shows(client, venues, stations) -> list:
    content = await fetch(client, ev.AGENDA_URL, params=ev.agenda_params(time.time()))
    return ev.parse_agenda(content, venues, stations)


async def fetch_matches(client, path: Path) -> list:
    """Prochains matchs à domicile, avec leur stade ; ceux du jour restent jusqu'au lendemain."""

    async def ask(page, **params):
        await asyncio.sleep(SPORT_PAUSE_S)
        return await fetch(client, f"{ev.SPORT_URL}{page}.php", params=params)

    teams = {team for club in ev.CLUBS for team in ev.parse_teams(await ask("searchteams", t=club))}
    grounds, rows = {}, {}
    if path.exists():
        rows = {r["match"]["idEvent"]: r for r in json.loads(path.read_text(encoding="utf-8")) if ev.recent(r["match"])}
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


async def refresh_events(app):
    """Chaque source est indépendante : en panne, elle garde ses derniers événements connus."""
    client, known = app.state.client, app.state.known_events
    served = {s for trips in app.state.crowding.demand.ridership.trips.values() for t in trips for s in t[:2]}
    stations = [
        (station_key(s.name), s.lat, s.lon)
        for s in app.state.network.stations.values()
        if station_key(s.name) in served and any(app.state.network.lines[i].mode == "tram" for i in s.line_ids)
    ]

    async def shows():
        return await fetch_shows(client, await venues(), stations)

    async def matches():
        path, places = DATA / "matchs.json", await venues()
        rows = await stored(path, MATCHES_MAX_AGE_S, lambda: fetch_matches(client, path))
        events = [ev.match_event(r["match"], load_venue(r["ground"]), places, stations) for r in rows]
        return [e for e in events if e]

    async def venues():
        async with app.state.venues_lock:
            rows = await stored(DATA / "lieux.json", VENUES_MAX_AGE_S, lambda: fetch_venues(client))
        return [load_venue(row) for row in rows]

    async def fairs():
        rows = await stored(DATA / "marches.json", FAIRS_MAX_AGE_S, lambda: fetch_fairs(client))
        return ev.fairs(rows, stations, service_time(time.time())[0])

    async def update(name, source):
        try:
            known[name] = await source()
        except Exception as error:
            log.warning("Événements indisponibles (%s) : %r", name, error)
        app.state.context.events = ev.merge_events(*known.values())

    await asyncio.gather(update("matchs", matches), update("spectacles", shows), update("marchés", fairs))


async def refresh_weather(app):
    content = await fetch(app.state.client, ctx.WEATHER_URL, params=ctx.WEATHER_PARAMS)
    app.state.context.weather = ctx.parse_weather(content)


async def repeat(task, app, period):
    """Une source de contexte en panne ne doit jamais empêcher le reste de fonctionner."""
    while True:
        try:
            await task(app)
        except Exception as error:
            log.warning("Contexte indisponible (%s) : %r", task.__name__, error)
        await asyncio.sleep(period)


@asynccontextmanager
async def lifespan(app):
    async with httpx.AsyncClient(timeout=10, follow_redirects=True, headers=AGENT) as client:
        app.state.client = client
        app.state.context = ctx.Context()
        app.state.trains = {}
        app.state.known_events = {}
        app.state.venues_lock = asyncio.Lock()
        app.state.crowding = Crowding(Demand(load_ridership(), app.state.context))
        app.state.crowding_lock = asyncio.Lock()
        app.state.crowding_of = (None, float("-inf"))
        app.state.relief_cache = (None, None)
        app.state.timetable_cache = (None, None)
        app.state.vehicles_cache = (float("-inf"), None)
        app.state.network = await fetch_network(client)
        app.state.vehicles = sources.LiveFeed(
            client, sources.VEHICLES_URL, realtime.parse_feed, ttl=10
        )
        app.state.trip_updates = sources.LiveFeed(
            client,
            sources.TRIP_UPDATES_URL,
            lambda content: realtime.index_trip_updates(realtime.parse_feed(content)),
            ttl=15,
        )
        app.state.alerts = sources.LiveFeed(
            client, sources.ALERTS_URL, realtime.parse_feed, ttl=60, max_stale=3600
        )
        tasks = [
            asyncio.create_task(job)
            for job in (
                refresh_network(app),
                repeat(refresh_trains, app, TRAINS_REFRESH_S),
                repeat(refresh_events, app, EVENTS_REFRESH_S),
                repeat(refresh_weather, app, WEATHER_REFRESH_S),
            )
        ]
        yield
        for task in tasks:
            task.cancel()


app = FastAPI(title="Transports Montpellier", lifespan=lifespan)


class Compression(GZipMiddleware):
    """Les tuiles de la maquette sont déjà compressées : les recompresser bloquerait le serveur."""

    async def __call__(self, scope, receive, send):
        compressed = scope["type"] == "http" and scope["path"].startswith("/maquette/tiles/")
        await (self.app if compressed else super().__call__)(scope, receive, send)


app.add_middleware(Compression, minimum_size=1000)


@app.exception_handler(sources.FeedUnavailable)
async def feed_unavailable(request, error):
    return JSONResponse({"detail": "Flux temps réel TaM indisponible"}, status_code=503)


@app.get("/api/network")
async def get_network(request: Request):
    return request.app.state.network.to_json()


@app.get("/api/vehicles")
async def get_vehicles(request: Request):
    state = request.app.state
    computed_at, payload = state.vehicles_cache
    if time.monotonic() - computed_at < VEHICLES_CACHE_S:
        return {**payload, "now": time.time()}
    feed = await state.vehicles.get()
    try:
        updates = await state.trip_updates.get()
    except sources.FeedUnavailable:
        updates = {}  # les positions restent utiles sans les retards
    now = time.time()
    await refresh_crowding(state, updates, feed)
    payload = {
        "time": feed.header.timestamp,
        "vehicles": realtime.vehicles(feed, updates, state.network, now),
        "events": current_events(state, now),
        "conditions": conditions(state, now),
    }
    for vehicle in payload["vehicles"]:
        vehicle["crowding"] = state.crowding.on_board(vehicle["trip"], now)
        vehicle["why"] = state.crowding.why_on_board(vehicle["trip"], state.network, now)
    state.vehicles_cache = (time.monotonic(), payload)
    return {**payload, "now": time.time()}


@app.get("/api/relief")
async def get_relief(request: Request):
    """Le relief de la journée ne change qu'avec la date ou le réseau."""
    state = request.app.state
    day, network = service_time(time.time())[0], state.network
    known, payload = state.relief_cache
    if known is None or known[0] != day or known[1] is not network:
        ridership = state.crowding.demand.ridership
        payload = await asyncio.to_thread(relief, network, ridership, day)
        state.relief_cache = ((day, network), payload)
    return payload


@app.get("/api/timetable")
async def get_timetable(request: Request):
    """Horaires prévus du jour, pour les temps de trajet de la ville élastique."""
    state = request.app.state
    day, network = service_time(time.time())[0], state.network
    known, payload = state.timetable_cache
    if known is None or known[0] != day or known[1] is not network:
        content = await asyncio.to_thread((DATA / "gtfs.zip").read_bytes)
        payload = await asyncio.to_thread(timetable, content, network, day)
        state.timetable_cache = ((day, network), payload)
    return payload


@app.get("/api/stops/{stop_id}/departures")
async def get_departures(stop_id: str, request: Request):
    state = request.app.state
    station = state.network.stations.get(stop_id)
    if station is None:
        raise HTTPException(404, "Arrêt inconnu")
    updates = await state.trip_updates.get()
    try:
        feed = await state.vehicles.get()
    except sources.FeedUnavailable:
        feed = None
    await refresh_crowding(state, updates, feed)
    now = time.time()
    departures = realtime.departures(station, updates, state.network, now)
    stop_ids = set(station.stop_ids)
    for departure in departures:
        departure["crowding"] = state.crowding.on_arrival(
            departure["trip"], state.network, stop_ids
        )
        departure["length"] = state.crowding.length(departure["trip"], state.network)
    key = station_key(station.name)
    return {
        "departures": departures,
        "platforms": state.crowding.platforms(station, state.network, now),
        "events": [e for e in current_events(state, now) if key in e["stops"]],
    }


def conditions(state, now: float) -> dict:
    """Particularités du moment, pour nommer ce qui modifie l'affluence."""
    ridership, day = state.crowding.demand.ridership, service_time(now)[0]
    return {
        "day": ridership.day_name(day),
        # Hausse ou baisse de chaque motif propre à cette date, en pourcentage.
        "season": {
            purpose: round(100 * (factor - 1))
            for purpose, factor in zip(PURPOSES, ridership.season_factors(day))
        },
        "weather": state.context.weather_reason(now),
    }


def current_events(state, now: float) -> list:
    return state.context.current_events(state.crowding.demand.ridership, now)


async def refresh_crowding(state, updates: dict, feed) -> None:
    """Rejoue la simulation quand de nouvelles prévisions arrivent, une fois pour tous."""
    async with state.crowding_lock:
        source, computed_at = state.crowding_of
        if updates is source and time.monotonic() - computed_at < CROWDING_MAX_AGE_S:
            return
        lengths = {
            e.vehicle.trip.trip_id: (model_of(e.vehicle.vehicle.id) or {}).get("length")
            for e in (feed.entity if feed else ())
        }
        await asyncio.to_thread(
            state.crowding.refresh,
            updates,
            state.network,
            realtime.event_time,
            lengths,
            time.time(),
        )
        state.crowding_of = (updates, time.monotonic())


@app.get("/api/trips/{trip_id}")
async def get_trip(trip_id: str, request: Request):
    state = request.app.state
    update = (await state.trip_updates.get()).get(trip_id)
    if update is None:
        raise HTTPException(404, "Course sans prévision")
    return {"stops": realtime.next_stops(update, state.network, time.time())}


@app.get("/api/alerts")
async def get_alerts(request: Request):
    state = request.app.state
    return {"alerts": realtime.alerts(await state.alerts.get(), state.network, time.time())}


class Pages(StaticFiles):
    """Le navigateur redemande si chaque fichier a changé : une mise à jour se voit aussitôt.

    Exception : les tuiles de la maquette demandées avec leur version (`?v=`), qu'il garde pour de bon.
    """

    def file_response(self, full_path, stat_result, scope, status_code=200):
        response = super().file_response(full_path, stat_result, scope, status_code)
        dated = "/maquette/tiles/" in scope["path"] and scope["query_string"].startswith(b"v=")
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable" if dated else "no-cache"
        return response


app.mount("/", Pages(directory=ROOT / "web", html=True), name="web")
