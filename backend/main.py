"""API HTTP et fichiers statiques : lit uniquement Redis et PostgreSQL, sans appel externe."""

import asyncio
import base64
import gzip
import hashlib
import json
import logging
import os
import re
import time
from collections import OrderedDict, defaultdict
from contextlib import asynccontextmanager
from dataclasses import dataclass, replace
from datetime import date
from pathlib import Path
from urllib.parse import quote

import asyncpg
import redis.asyncio as aioredis
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import MutableHeaders

from . import db, live, pages, punctuality, ridership

ROOT = Path(__file__).resolve().parent.parent
DOC_CACHE_S = 60
DOC_RETRY_S = 5  # après un échec, délai avant de solliciter à nouveau la base
PUNCTUALITY_CACHE_MAX = 256
DB_TIMEOUT_S = 2.0
REDIS_TIMEOUT_S = 1.5
MAX_DEPARTURES = 20
SONDE_CACHE_S = 10
LIVE_MAX_AGE_S = 15 * 60  # la nuit, le collecteur relève encore toutes les 5 minutes
BACKUP_MAX_AGE_S = 26 * 3600

DB_ERRORS = db.DB_ERRORS
REDIS_ERRORS = (aioredis.RedisError, OSError, asyncio.TimeoutError)
URL_RE = re.compile(r"[a-zA-Z][a-zA-Z0-9+.-]*://\S+")

log = logging.getLogger("uvicorn.error")


MAP_TILES = "https://tiles.openfreemap.org"
INLINE_SCRIPT_RE = re.compile(r"<script(?![^>]*\ssrc\s*=)[^>]*>(.*?)</script>", re.S)


def web_version(web: Path = ROOT / "web") -> str:
    """Empreinte du dossier web/ (sans les tuiles 3D, 1,4 Go) pour versionner le cache du service worker."""
    digest = hashlib.sha256()
    for root, dirs, files in os.walk(web):
        rel_root = Path(root).relative_to(web)
        # Ne jamais parcourir les tuiles de la maquette (1,4 Go).
        dirs[:] = sorted(d for d in dirs if not (rel_root == Path("maquette") and d == "tiles"))
        for name in sorted(files):
            path = Path(root) / name
            digest.update((rel_root / name).as_posix().encode("utf-8"))
            digest.update(b"\0")
            digest.update(path.read_bytes())
            digest.update(b"\0")
    return digest.hexdigest()[:16]


def build_sw(web: Path = ROOT / "web") -> bytes:
    """Injecte l'empreinte de web/ dans sw.js : toute modification crée un nouveau cache."""
    source = (web / "sw.js").read_text(encoding="utf-8")
    return source.replace("__VERSION__", web_version(web), 1).encode("utf-8")


def content_policy(web: Path = ROOT / "web") -> str:
    """Tout ce qu'une page a le droit de charger ; ses scripts intégrés sont autorisés un par un."""
    scripts = {
        script
        for page in sorted(web.glob("**/index.html"))
        for script in INLINE_SCRIPT_RE.findall(page.read_text(encoding="utf-8"))
    }
    hashes = sorted(
        "'sha256-" + base64.b64encode(hashlib.sha256(s.encode()).digest()).decode() + "'" for s in scripts
    )
    return "; ".join([
        "default-src 'none'",
        " ".join(["script-src 'self'", *hashes]),
        "style-src 'self' 'unsafe-inline'",  # styles posés par la carte et les fiches
        f"img-src 'self' data: blob: {MAP_TILES}",
        f"connect-src 'self' blob: {MAP_TILES}",
        "font-src 'self'",
        "worker-src 'self' blob:",
        "manifest-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
    ])


class SecurityHeaders:
    """Ajoute à chaque réponse les consignes de sécurité destinées au navigateur."""

    def __init__(self, app, policy: str):
        self.app = app
        self.headers = {
            "Content-Security-Policy": policy,
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "strict-origin-when-cross-origin",
            "Cross-Origin-Opener-Policy": "same-origin",
            "Permissions-Policy": "geolocation=(self), camera=(), microphone=(), payment=(), usb=()",
        }

    async def __call__(self, scope, receive, send):
        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update(self.headers)
            await send(message)

        await self.app(scope, receive, send_with_headers if scope["type"] == "http" else send)


@dataclass(frozen=True)
class Document:
    """Document servi à tous, compressé une seule fois par version."""

    read_at: float
    body: bytes
    gzipped: bytes
    etag: str


def make_document(read_at: float, body: bytes) -> Document:
    etag = 'W/"' + hashlib.sha256(body).hexdigest()[:32] + '"'
    return Document(read_at, body, gzip.compress(body, 6, mtime=0), etag)


def send_document(request: Request, document: Document) -> Response:
    headers = {"ETag": document.etag, "Cache-Control": "no-cache", "Vary": "Accept-Encoding"}
    known = {tag.strip() for tag in request.headers.get("if-none-match", "").split(",")}
    if document.etag in known:
        return Response(status_code=304, headers=headers)
    if "gzip" in request.headers.get("accept-encoding", "").lower():
        return Response(document.gzipped, media_type="application/json", headers=headers | {"Content-Encoding": "gzip"})
    return Response(document.body, media_type="application/json", headers=headers)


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


_HOLIDAYS: list[tuple[date, date]] | None = None


def _school_holidays() -> list[tuple[date, date]]:
    global _HOLIDAYS
    if _HOLIDAYS is None:
        raw = json.loads(ridership.DATA.read_text(encoding="utf-8"))
        _HOLIDAYS = [tuple(map(date.fromisoformat, p)) for p in raw["school_holidays"]]
    return _HOLIDAYS


def create_app(
    *,
    pool: asyncpg.Pool | None = None,
    redis=None,
    database_url: str | None = None,
    redis_url: str | None = None,
    clock=time.time,
    monotonic=time.monotonic,
    web_dir: Path = ROOT / "web",
    holidays: list[tuple[date, date]] | None = None,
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
        app.state.doc_cache = {}  # {nom: Document}
        app.state.doc_retry_at = {}  # {nom: monotonic}
        app.state.doc_locks = defaultdict(asyncio.Lock)
        app.state.station_ids = None  # (monotonic, set[str], dict[str, int])
        app.state.holidays = _school_holidays() if holidays is None else holidays
        app.state.schedule_parsed = None  # (etag, dict)
        app.state.site = None  # (etags, pages.Site)
        app.state.site_lock = asyncio.Lock()
        app.state.punctuality_cache = OrderedDict()  # {station_id: (date, Document)}
        app.state.punctuality_retry_at = {}  # {station_id: monotonic}
        app.state.punctuality_locks = defaultdict(asyncio.Lock)
        app.state.sonde = None  # (monotonic, dict)
        app.state.sonde_lock = asyncio.Lock()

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

    # Pas de page /docs : elle chargerait du code d'un autre site et décrirait l'API à tout le monde.
    app = FastAPI(
        title="Transports Montpellier", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None
    )
    _init_state(app)
    app.add_middleware(Compression, minimum_size=1000)
    app.add_middleware(SecurityHeaders, policy=content_policy(web_dir))
    sw_body = build_sw(web_dir) if (web_dir / "sw.js").is_file() else None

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

    async def get_document(state, name: str) -> Document:
        # Un seul lecteur à la fois : cent visiteurs simultanés ne font qu'une lecture en base.
        async with state.doc_locks[name]:
            return await read_document(state, name)

    async def read_document(state, name: str) -> Document:
        now_m = state.monotonic()
        cached = state.doc_cache.get(name)
        if cached is not None and now_m - cached.read_at < DOC_CACHE_S:
            return cached
        # Base en panne : ceux qui attendent le verrou ne refont pas chacun leur tentative, et
        # l'ancienne copie vaut mieux qu'une erreur.
        try:
            if now_m < state.doc_retry_at.get(name, 0):
                raise HTTPException(503, "Base de données indisponible")
            try:
                active_pool = await get_pool(state)
                row = await asyncio.wait_for(db.load_document(active_pool, name), timeout=DB_TIMEOUT_S)
            except (HTTPException, *DB_ERRORS):
                state.doc_retry_at[name] = state.monotonic() + DOC_RETRY_S
                raise HTTPException(503, "Base de données indisponible")
        except HTTPException:
            if cached is None:
                raise
            return cached
        if row is None:
            raise HTTPException(503, "Données réseau indisponibles")
        if cached is not None and cached.body == row[0]:
            document = replace(cached, read_at=now_m)
        else:
            document = await asyncio.to_thread(make_document, now_m, row[0])
        state.doc_cache[name] = document
        if name == "network":
            state.station_ids = None
        return document

    async def _network_index(state) -> tuple[set[str], dict[str, int]] | None:
        now_m = state.monotonic()
        if state.station_ids is not None and now_m - state.station_ids[0] < DOC_CACHE_S:
            return state.station_ids[1], state.station_ids[2]
        try:
            data = json.loads((await get_document(state, "network")).body)
        except (HTTPException, ValueError):
            return None
        ids = {stop["id"] for stop in data.get("stops", ()) if "id" in stop}
        line_order = {
            line["id"]: idx for idx, line in enumerate(data.get("lines", ())) if "id" in line
        }
        state.station_ids = (now_m, ids, line_order)
        return ids, line_order

    async def known_station_ids(state) -> set[str] | None:
        info = await _network_index(state)
        return None if info is None else info[0]

    async def get_tram_schedule(state) -> dict | None:
        doc = await get_document(state, "tram_schedule")
        cached = state.schedule_parsed
        if cached is not None and cached[0] == doc.etag:
            return cached[1]
        try:
            parsed = json.loads(doc.body)
        except ValueError:
            return None
        state.schedule_parsed = (doc.etag, parsed)
        return parsed

    async def get_punctuality_document(
        state, station_id: str, line_order: dict[str, int]
    ) -> Document:
        # Un seul lecteur à la fois par arrêt, et cache mémoire borné à durée limitée.
        async with state.punctuality_locks[station_id]:
            today = ridership.service_time(state.clock())[0]
            now_m = state.monotonic()
            cached = state.punctuality_cache.get(station_id)
            same_day_doc = cached[1] if (cached is not None and cached[0] == today) else None
            if same_day_doc is not None and now_m - same_day_doc.read_at < DOC_CACHE_S:
                state.punctuality_cache.move_to_end(station_id)
                return same_day_doc

            if now_m < state.punctuality_retry_at.get(station_id, 0):
                if same_day_doc is not None:
                    return same_day_doc
                raise HTTPException(503, "Base de données indisponible")

            try:
                active_pool = await get_pool(state)
                rows = await asyncio.wait_for(
                    db.load_typical_delays(active_pool, station_id),
                    timeout=DB_TIMEOUT_S,
                )
            except (HTTPException, *DB_ERRORS):
                state.punctuality_retry_at[station_id] = state.monotonic() + DOC_RETRY_S
                if same_day_doc is not None:
                    return same_day_doc
                raise HTTPException(503, "Base de données indisponible")

            today_schedule = None
            try:
                sched = await get_tram_schedule(state)
                if sched and sched.get("date") == today.isoformat():
                    today_schedule = sched.get("stations", {}).get(station_id)
            except HTTPException:
                pass

            payload = punctuality.build_station_payload(
                station_id,
                rows,
                today,
                state.holidays,
                today_schedule=today_schedule,
                line_order=line_order,
            )
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            if same_day_doc is not None and same_day_doc.body == body:
                document = replace(same_day_doc, read_at=now_m)
            else:
                document = await asyncio.to_thread(make_document, now_m, body)

            state.punctuality_cache[station_id] = (today, document)
            state.punctuality_cache.move_to_end(station_id)
            while len(state.punctuality_cache) > PUNCTUALITY_CACHE_MAX:
                state.punctuality_cache.popitem(last=False)
            return document

    @app.get("/api/health")
    async def get_health():
        return {"ok": True}

    async def positions_fresh(state) -> bool:
        """Le collecteur relève, et la TaM ne renvoie pas toujours les mêmes positions."""
        try:
            r = get_redis(state)
            job = await asyncio.wait_for(live.get_field(r, live.STATUS_KEY, "tam-live"), timeout=REDIS_TIMEOUT_S)
            payload = await asyncio.wait_for(live.get(r, "live:vehicles"), timeout=REDIS_TIMEOUT_S)
        except (HTTPException, *REDIS_ERRORS):
            return False
        if payload is None or not (job or {}).get("last_success"):
            return False
        # Aucun véhicule : c'est la nuit, ou un jour sans service.
        times = [v["time"] for v in payload["vehicles"] if v.get("time")]
        oldest = min(job["last_success"], max(times, default=job["last_success"]))
        return state.clock() - oldest < LIVE_MAX_AGE_S

    async def backup_fresh(state) -> bool:
        """`deploy/sauvegarde.sh` note en base la date de la dernière copie."""
        try:
            info = await asyncio.wait_for(
                db.load_document_info(await get_pool(state), "sauvegarde"), timeout=DB_TIMEOUT_S
            )
        except (HTTPException, *DB_ERRORS):
            return False
        return info is not None and state.clock() - info[2].timestamp() < BACKUP_MAX_AGE_S

    @app.api_route("/api/sante", methods=["GET", "HEAD"])
    async def get_sante(request: Request):
        """Pour une alerte externe : 503 en cas de panne, sans rien dire de sa cause."""
        state = request.app.state
        async with state.sonde_lock:
            now_m = state.monotonic()
            if state.sonde is None or now_m - state.sonde[0] >= SONDE_CACHE_S:
                positions, backup = await asyncio.gather(positions_fresh(state), backup_fresh(state))
                state.sonde = (now_m, {"ok": positions and backup, "positions": positions, "sauvegarde": backup})
            result = state.sonde[1]
        return JSONResponse(result, 200 if result["ok"] else 503, headers={"Cache-Control": "no-store"})

    @app.get("/api/network")
    async def get_network(request: Request):
        return send_document(request, await get_document(request.app.state, "network"))

    @app.get("/api/relief")
    async def get_relief(request: Request):
        return send_document(request, await get_document(request.app.state, "relief"))

    @app.get("/api/timetable")
    async def get_timetable(request: Request):
        return send_document(request, await get_document(request.app.state, "timetable"))

    @app.get("/api/punctuality/{station_id}")
    async def get_punctuality(station_id: str, request: Request):
        state = request.app.state
        info = await _network_index(state)
        if info is None:
            raise HTTPException(503, "Données réseau indisponibles")
        ids, line_order = info
        if station_id not in ids:
            raise HTTPException(404, "Arrêt inconnu")
        document = await get_punctuality_document(state, station_id, line_order)
        return send_document(request, document)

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
                accuracy = entry.get("accuracy")
                return {
                    "stops": stops,
                    "accuracy": accuracy if isinstance(accuracy, list) else [],
                }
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

    async def get_site(state) -> pages.Site:
        """Réseau et horaires du jour tels que les pages les racontent, relus quand l'un des documents change."""
        async with state.site_lock:
            documents = [await get_document(state, name) for name in ("network", "timetable", "tram_schedule")]
            etags = tuple(d.etag for d in documents)
            if state.site is None or state.site[0] != etags:
                try:
                    site = await asyncio.to_thread(
                        lambda: pages.build_site(*(json.loads(d.body) for d in documents))
                    )
                except (ValueError, KeyError, TypeError, IndexError):
                    log.exception("Pages des arrêts et des lignes impossibles à préparer")
                    raise HTTPException(503, "Données réseau indisponibles")
                state.site = (etags, site)
            return state.site[1]

    def send_page(request: Request, html: str, media_type: str = "text/html") -> Response:
        body = html.encode("utf-8")
        etag = 'W/"' + hashlib.sha256(body).hexdigest()[:32] + '"'
        headers = {"ETag": etag, "Cache-Control": "no-cache"}
        if etag in {tag.strip() for tag in request.headers.get("if-none-match", "").split(",")}:
            return Response(status_code=304, headers=headers)
        return Response(body, media_type=media_type, headers=headers)

    def by_id(kind: str, key: str, slugs: dict[str, str]) -> Response:
        """La carte ne connaît que les identifiants : elle est renvoyée vers l'adresse lisible."""
        if key in slugs:
            return RedirectResponse(f"/{kind}/{slugs[key]}/", 307)
        return HTMLResponse(pages.missing_page(), 404)

    @app.api_route("/arret/{key}/", methods=["GET", "HEAD"])
    async def get_stop_page(key: str, request: Request):
        state = request.app.state
        site = await get_site(state)
        stop = site.stops.get(key)
        if stop is None:
            return by_id("arret", key, {s["id"]: k for k, s in site.stops.items()})
        try:
            _, line_order = await _network_index(state) or (None, {})
            measured = json.loads((await get_punctuality_document(state, stop["id"], line_order)).body)
        except (HTTPException, ValueError):
            measured = None  # la page vaut déjà par ses horaires
        return send_page(request, pages.stop_page(site, key, measured))

    @app.api_route("/ligne/{key}/", methods=["GET", "HEAD"])
    async def get_line_page(key: str, request: Request):
        site = await get_site(request.app.state)
        if key not in site.line_slugs:
            return by_id("ligne", key, {i: k for k, i in site.line_slugs.items()})
        return send_page(request, pages.line_page(site, key))

    @app.api_route("/arret/{key}", methods=["GET", "HEAD"])
    @app.api_route("/ligne/{key}", methods=["GET", "HEAD"])
    async def add_slash(key: str, request: Request):
        kind = request.url.path.split("/")[1]
        return RedirectResponse(f"/{kind}/{quote(key, safe='')}/", 308)

    @app.api_route("/sitemap.xml", methods=["GET", "HEAD"])
    async def get_sitemap(request: Request):
        """Les pages fixes, puis celles des arrêts et des lignes du moment."""
        sitemap = (web_dir / "sitemap.xml").read_text(encoding="utf-8")
        try:
            sitemap = pages.add_to_sitemap(sitemap, pages.addresses(await get_site(request.app.state)))
        except HTTPException:
            pass
        return send_page(request, sitemap, "application/xml")

    if sw_body is not None:

        @app.api_route("/sw.js", methods=["GET", "HEAD"])
        async def get_sw(request: Request):
            return Response(
                b"" if request.method == "HEAD" else sw_body,
                media_type="text/javascript; charset=utf-8",
                headers={"Cache-Control": "no-cache", "Content-Length": str(len(sw_body))},
            )

    app.mount("/", Pages(directory=web_dir, html=True), name="web")
    return app


app = create_app()
