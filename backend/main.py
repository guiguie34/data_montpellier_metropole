"""API HTTP et fichiers statiques : lit uniquement Redis et PostgreSQL, sans appel externe."""

import asyncio
import json
import logging
import os
import re
import time
from contextlib import asynccontextmanager
from pathlib import Path

import asyncpg
import redis.asyncio as aioredis
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles

from . import db, live

ROOT = Path(__file__).resolve().parent.parent
DOC_CACHE_S = 60
DB_TIMEOUT_S = 2.0
REDIS_TIMEOUT_S = 1.5
MAX_DEPARTURES = 20

DB_ERRORS = db.DB_ERRORS
REDIS_ERRORS = (aioredis.RedisError, OSError, asyncio.TimeoutError)
URL_RE = re.compile(r"[a-zA-Z][a-zA-Z0-9+.-]*://\S+")

log = logging.getLogger("uvicorn.error")


def _sanitize_error(message) -> str | None:
    """Nettoie un message d'erreur avant exposition publique (ni URL ni trace)."""
    if not message:
        return None
    line = str(message).splitlines()[0].strip()
    if not line or "Traceback" in line:
        return "Erreur interne"
    cleaned = URL_RE.sub("[masqué]", line)
    return cleaned[:120]


class Compression(GZipMiddleware):
    """Les tuiles de la maquette sont déjà compressées : les recompresser bloquerait le serveur."""

    async def __call__(self, scope, receive, send):
        compressed = scope["type"] == "http" and scope["path"].startswith("/maquette/tiles/")
        await (self.app if compressed else super().__call__)(scope, receive, send)


class Pages(StaticFiles):
    """Le navigateur redemande si chaque fichier a changé : une mise à jour se voit aussitôt.

    Exception : les tuiles de la maquette demandées avec leur version (`?v=`), qu'il garde pour de bon.
    """

    def file_response(self, full_path, stat_result, scope, status_code=200):
        response = super().file_response(full_path, stat_result, scope, status_code)
        dated = "/maquette/tiles/" in scope["path"] and scope["query_string"].startswith(b"v=")
        response.headers["Cache-Control"] = (
            "public, max-age=31536000, immutable" if dated else "no-cache"
        )
        return response


def create_app(
    *,
    pool: asyncpg.Pool | None = None,
    redis=None,
    database_url: str | None = None,
    redis_url: str | None = None,
    clock=time.time,
    monotonic=time.monotonic,
) -> FastAPI:
    """Construit l'application FastAPI ; les connexions peuvent être injectées pour les tests."""

    def _init_state(app: FastAPI) -> None:
        if getattr(app.state, "_initialized", False):
            return
        app.state._initialized = True
        app.state.pool = pool
        app.state.owns_pool = False
        app.state.pool_lock = asyncio.Lock()
        app.state.redis = redis
        app.state.owns_redis = False
        app.state.database_url = database_url
        app.state.redis_url = redis_url
        app.state.clock = clock
        app.state.monotonic = monotonic
        app.state.doc_cache = {}  # {nom: (monotonic, bytes)}
        app.state.station_ids = None  # (monotonic, set[str])

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        _init_state(app)
        if app.state.redis is None:
            url = app.state.redis_url or os.environ.get("REDIS_URL")
            if url:
                app.state.redis = live.connect(
                    url,
                    socket_connect_timeout=REDIS_TIMEOUT_S,
                    socket_timeout=REDIS_TIMEOUT_S,
                )
                app.state.owns_redis = True
        yield
        if app.state.owns_redis and app.state.redis is not None:
            try:
                await app.state.redis.aclose()
            except Exception:
                pass
            app.state.redis = None
        if app.state.owns_pool and app.state.pool is not None:
            await db.close_pool(app.state.pool)
            app.state.pool = None

    app = FastAPI(title="Transports Montpellier", lifespan=lifespan)
    _init_state(app)
    app.add_middleware(Compression, minimum_size=1000)

    async def get_pool(state) -> asyncpg.Pool:
        if state.pool is not None:
            return state.pool
        url = state.database_url or os.environ.get("DATABASE_URL")
        if not url:
            raise HTTPException(503, "Base de données indisponible")
        async with state.pool_lock:
            if state.pool is not None:
                return state.pool
            try:
                state.pool = await asyncio.wait_for(
                    db.connect(
                        url,
                        min_size=0,
                        max_size=5,
                        timeout=DB_TIMEOUT_S,
                        command_timeout=DB_TIMEOUT_S,
                    ),
                    timeout=DB_TIMEOUT_S,
                )
                state.owns_pool = True
            except DB_ERRORS:
                raise HTTPException(503, "Base de données indisponible")
        return state.pool

    def get_redis(state):
        if state.redis is not None:
            return state.redis
        url = state.redis_url or os.environ.get("REDIS_URL")
        if not url:
            raise HTTPException(503, "Flux temps réel TaM indisponible")
        state.redis = live.connect(
            url,
            socket_connect_timeout=REDIS_TIMEOUT_S,
            socket_timeout=REDIS_TIMEOUT_S,
        )
        state.owns_redis = True
        return state.redis

    async def get_document(state, name: str) -> bytes:
        now_m = state.monotonic()
        cached = state.doc_cache.get(name)
        if cached is not None and now_m - cached[0] < DOC_CACHE_S:
            return cached[1]
        active_pool = await get_pool(state)
        try:
            row = await asyncio.wait_for(db.load_document(active_pool, name), timeout=DB_TIMEOUT_S)
        except DB_ERRORS:
            raise HTTPException(503, "Base de données indisponible")
        if row is None:
            raise HTTPException(503, "Données réseau indisponibles")
        body = row[0]
        state.doc_cache[name] = (now_m, body)
        if name == "network":
            state.station_ids = None
        return body

    async def known_station_ids(state) -> set[str] | None:
        now_m = state.monotonic()
        if state.station_ids is not None and now_m - state.station_ids[0] < DOC_CACHE_S:
            return state.station_ids[1]
        try:
            raw = await get_document(state, "network")
            data = json.loads(raw)
        except (HTTPException, ValueError):
            return None
        ids = {stop["id"] for stop in data.get("stops", ()) if "id" in stop}
        state.station_ids = (now_m, ids)
        return ids

    @app.get("/api/health")
    async def get_health():
        return {"ok": True}

    @app.get("/api/network")
    async def get_network(request: Request):
        body = await get_document(request.app.state, "network")
        return Response(content=body, media_type="application/json")

    @app.get("/api/relief")
    async def get_relief(request: Request):
        body = await get_document(request.app.state, "relief")
        return Response(content=body, media_type="application/json")

    @app.get("/api/timetable")
    async def get_timetable(request: Request):
        body = await get_document(request.app.state, "timetable")
        return Response(content=body, media_type="application/json")

    @app.get("/api/vehicles")
    async def get_vehicles(request: Request):
        state = request.app.state
        r = get_redis(state)
        try:
            payload = await asyncio.wait_for(live.get(r, "live:vehicles"), timeout=REDIS_TIMEOUT_S)
        except REDIS_ERRORS:
            raise HTTPException(503, "Flux temps réel TaM indisponible")
        if payload is None:
            raise HTTPException(503, "Flux temps réel TaM indisponible")
        return {**payload, "now": state.clock()}

    @app.get("/api/stops/{stop_id}/departures")
    async def get_departures(stop_id: str, request: Request):
        state = request.app.state
        r = get_redis(state)
        try:
            entry = await asyncio.wait_for(
                live.get_field(r, "live:departures", stop_id), timeout=REDIS_TIMEOUT_S
            )
            if entry is not None:
                now = state.clock()
                departures = [d for d in entry.get("departures", []) if d["time"] >= now][
                    :MAX_DEPARTURES
                ]
                return {**entry, "departures": departures}
            has_live = bool(await asyncio.wait_for(r.exists("live:departures"), timeout=REDIS_TIMEOUT_S))
        except REDIS_ERRORS:
            raise HTTPException(503, "Flux temps réel TaM indisponible")

        if has_live:
            raise HTTPException(404, "Arrêt inconnu")
        ids = await known_station_ids(state)
        if ids is not None and stop_id not in ids:
            raise HTTPException(404, "Arrêt inconnu")
        raise HTTPException(503, "Flux temps réel TaM indisponible")

    @app.get("/api/trips/{trip_id}")
    async def get_trip(trip_id: str, request: Request):
        state = request.app.state
        r = get_redis(state)
        try:
            entry = await asyncio.wait_for(
                live.get_field(r, "live:trips", trip_id), timeout=REDIS_TIMEOUT_S
            )
            if entry is not None:
                now = state.clock()
                stops = [s for s in entry.get("stops", []) if s["time"] >= now]
                return {"stops": stops}
            has_live = bool(
                await asyncio.wait_for(r.exists("live:trips"), timeout=REDIS_TIMEOUT_S)
                or await asyncio.wait_for(r.exists("live:departures"), timeout=REDIS_TIMEOUT_S)
            )
        except REDIS_ERRORS:
            raise HTTPException(503, "Flux temps réel TaM indisponible")

        if has_live:
            raise HTTPException(404, "Course sans prévision")
        raise HTTPException(503, "Flux temps réel TaM indisponible")

    @app.get("/api/alerts")
    async def get_alerts(request: Request):
        state = request.app.state
        r = get_redis(state)
        try:
            items = await asyncio.wait_for(live.get(r, "live:alerts"), timeout=REDIS_TIMEOUT_S)
        except REDIS_ERRORS:
            raise HTTPException(503, "Flux temps réel TaM indisponible")
        if items is None:
            raise HTTPException(503, "Flux temps réel TaM indisponible")
        now = state.clock()
        active = [a for a in items if not (a.get("end") and a["end"] < now)]
        return {"alerts": active}

    @app.get("/api/status")
    async def get_status(request: Request):
        state = request.app.state
        r = get_redis(state)
        try:
            raw_jobs = await asyncio.wait_for(live.statuses(r), timeout=REDIS_TIMEOUT_S)
            pause_until = await asyncio.wait_for(live.get(r, live.PAUSE_KEY), timeout=REDIS_TIMEOUT_S)
            vehicles = await asyncio.wait_for(live.get(r, "live:vehicles"), timeout=REDIS_TIMEOUT_S)
        except REDIS_ERRORS:
            raise HTTPException(503, "État du collecteur indisponible")

        now = state.clock()
        jobs_info = {}
        for name, info in sorted(raw_jobs.items()):
            last_success = info.get("last_success")
            age = (
                round(max(0.0, now - last_success), 1)
                if isinstance(last_success, (int, float)) and not isinstance(last_success, bool)
                else None
            )
            jobs_info[name] = {
                "last_success": last_success,
                "age_s": age,
                "last_error": info.get("last_error"),
                "error": _sanitize_error(info.get("error")),
            }

        tam_pause = None
        if isinstance(pause_until, (int, float)) and not isinstance(pause_until, bool) and pause_until > now:
            tam_pause = {
                "until": pause_until,
                "remaining_s": round(pause_until - now, 1),
            }

        live_age_s = None
        if isinstance(vehicles, dict):
            tam_live = jobs_info.get("tam-live") or {}
            if isinstance(tam_live.get("last_success"), (int, float)):
                live_age_s = round(max(0.0, now - tam_live["last_success"]), 1)
            elif isinstance(vehicles.get("time"), (int, float)):
                live_age_s = round(max(0.0, now - vehicles["time"]), 1)

        return {
            "jobs": jobs_info,
            "tam_pause": tam_pause,
            "live_age_s": live_age_s,
        }

    app.mount("/", Pages(directory=ROOT / "web", html=True), name="web")
    return app


app = create_app()
