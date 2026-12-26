"""Collecteur unique : interroge les sources externes, publie dans Redis et archive dans PostgreSQL."""

import asyncio
import csv
import io
import json
import logging
import math
import os
import signal
import sys
import time
import zipfile
from collections import deque
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import asyncpg
import httpx
import redis.asyncio as aioredis
from google.protobuf.message import DecodeError

from . import context as ctx
from . import db, events as ev, history, jobs, live, realtime, sources
from .crowding import Crowding
from .fleet import model_of
from .gtfs import Network, load_network
from .relief import relief
from .ridership import PARIS, Demand, load_ridership, service_time, station_key
from .tam import TamClient, TamPaused, next_delay
from .timetable import timetable

log = logging.getLogger(__name__)

LIVE_MAX_STALE_S = 300
LIVE_PERIOD_S = 35
LIVE_MINIMUM_S = 30  # la TaM publie parfois en retard : ne pas revenir aussitôt
NIGHT_PERIOD_S = 300
NIGHT_TTL_S = 660
ALERTS_PERIOD_S = 300
SNCF_DELAYS_PERIOD_S = 300
WEATHER_PERIOD_S = 3600
SHOWS_PERIOD_S = 6 * 3600
GTFS_MAX_AGE_S = 24 * 3600
TRACKS_MAX_AGE_S = 7 * 86400
VENUES_PERIOD_S = 30 * 86400
LOCK_RETRY_S = 15
HEARTBEAT_PERIOD_S = 30
HEARTBEAT_MAX_AGE_S = 120
GTFS_RETRY_INITIAL_S = 5
GTFS_RETRY_MAX_S = 300
SHUTDOWN_TASK_TIMEOUT_S = 5.0
SHUTDOWN_SAVE_TIMEOUT_S = 3.0

MAX_PENDING_PASSAGES = 50_000
MAX_PENDING_TRIPS = 20_000
MAX_PENDING_POSITIONS = 50_000

TRACK_SOURCES = (
    ("tram.json", sources.TRAM_TRACKS_URL),
    ("bus.json", sources.BUS_TRACKS_URL),
    ("bustram.json", sources.BUSTRAM_TRACKS_URL),
)

DB_ERRORS = db.DB_ERRORS
REDIS_ERRORS = (aioredis.RedisError, OSError, asyncio.TimeoutError)


def _utc(timestamp: float) -> datetime:
    return datetime.fromtimestamp(timestamp, timezone.utc)


def _json_bytes(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _decode_feed(raw: bytes):
    """Décode un flux GTFS-RT et rejette les contenus vides ou tronqués."""
    if not raw:
        raise ValueError("Flux protobuf vide")
    feed = realtime.parse_feed(raw)
    if not feed.IsInitialized():
        raise ValueError("Flux protobuf incomplet")
    return feed


def short_error(error: BaseException) -> str:
    """Résumé court d'une erreur, sans URL, identifiant ni trace interne."""
    if isinstance(error, TamPaused):
        return "TaM en pause (429)"
    if isinstance(error, httpx.HTTPStatusError):
        return f"HTTP {error.response.status_code}"
    if isinstance(error, httpx.TimeoutException):
        return "Délai dépassé"
    if isinstance(error, httpx.HTTPError):
        return "Erreur réseau"
    return type(error).__name__


def next_paris_time(
    now: float, hour: int, minute: int = 0, weekday: int | None = None
) -> float:
    """Prochain horodatage Unix pour heure:minute (Europe/Paris) strictement après `now`."""
    current = datetime.fromtimestamp(now, PARIS)
    day = current.date()
    for offset in range(8):
        candidate_day = day + timedelta(days=offset)
        if weekday is not None and candidate_day.weekday() != weekday:
            continue
        candidate = datetime(
            candidate_day.year,
            candidate_day.month,
            candidate_day.day,
            hour,
            minute,
            tzinfo=PARIS,
        )
        ts = candidate.timestamp()
        if ts > now:
            return ts
    raise RuntimeError("Impossible de calculer la prochaine échéance")


@dataclass
class ScheduledTask:
    name: str
    next_run: float
    compute_next: object
    run: object


class Scheduler:
    """Planificateur léger en heure de Paris, pilotable par une horloge injectée."""

    def __init__(self, clock=time.time):
        self.clock = clock
        self.tasks: list[ScheduledTask] = []

    def add_daily(self, name: str, hour: int, minute: int, run) -> None:
        now = self.clock()
        compute = lambda ts: next_paris_time(ts, hour, minute)
        self.tasks.append(ScheduledTask(name, compute(now), compute, run))

    def add_weekly(self, name: str, weekday: int, hour: int, minute: int, run) -> None:
        now = self.clock()
        compute = lambda ts: next_paris_time(ts, hour, minute, weekday=weekday)
        self.tasks.append(ScheduledTask(name, compute(now), compute, run))

    def add_periodic(self, name: str, period_s: float, run, *, first_run: float | None = None) -> None:
        now = self.clock()
        compute = lambda ts: ts + period_s
        self.tasks.append(
            ScheduledTask(name, now + period_s if first_run is None else first_run, compute, run)
        )

    def next_deadline(self) -> float | None:
        if not self.tasks:
            return None
        return min(task.next_run for task in self.tasks)

    def due(self, now: float | None = None) -> list[ScheduledTask]:
        ts = self.clock() if now is None else now
        return [task for task in self.tasks if task.next_run <= ts]

    async def run_due(self) -> list[str]:
        """Exécute toutes les tâches arrivées à échéance et reprogramme chacune."""
        ran = []
        now = self.clock()
        for task in self.due(now):
            task.next_run = task.compute_next(now)
            ran.append(task.name)
            try:
                await task.run()
            except Exception:
                log.exception("Échec inattendu de la tâche planifiée %s", task.name)
        return ran


def _network_rows(gtfs_zip: bytes, network: Network) -> tuple[list, list]:
    """Lignes et tous les quais référencés (avec leur station_id) pour `db.save_network`."""
    coords: dict[str, tuple[float, float]] = {}
    with zipfile.ZipFile(io.BytesIO(gtfs_zip)) as archive:
        with archive.open("stops.txt") as f:
            for row in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
                if row.get("stop_lat") and row.get("stop_lon"):
                    coords[row["stop_id"]] = (float(row["stop_lat"]), float(row["stop_lon"]))
    lines = [
        (line.id, line.name, line.long_name, line.mode, line.color, line.text_color)
        for line in network.lines.values()
    ]
    stops = []
    for station in network.stations.values():
        for stop_id in station.stop_ids:
            lat, lon = coords.get(stop_id, (station.lat, station.lon))
            name = network.stop_names.get(stop_id, station.name)
            stops.append((stop_id, name, station.id, lat, lon))
    return lines, stops


def _compute_live_payloads(
    crowding: Crowding,
    context: ctx.Context,
    network: Network,
    feed,
    updates: dict,
    *,
    vehicles_fresh: bool,
    updates_fresh: bool,
    now: float,
) -> tuple[dict | None, dict | None, dict | None]:
    """Exécute Crowding.refresh puis prépare les structures Redis (thread-safe)."""
    lengths = {
        e.vehicle.trip.trip_id: (model_of(e.vehicle.vehicle.id) or {}).get("length")
        for e in (feed.entity if feed else ())
        if e.HasField("vehicle")
    }
    crowding.refresh(updates, network, realtime.event_time, lengths, now)
    ridership = crowding.demand.ridership
    events_now = context.current_events(ridership, now)

    vehicles_payload = None
    if vehicles_fresh and feed is not None:
        v_list = realtime.vehicles(feed, updates, network, now)
        for vehicle in v_list:
            vehicle["crowding"] = crowding.on_board(vehicle["trip"], now)
            vehicle["why"] = crowding.why_on_board(vehicle["trip"], network, now)
        vehicles_payload = {
            "time": feed.header.timestamp,
            "vehicles": v_list,
            "events": events_now,
            "conditions": jobs.conditions(ridership, context, now),
        }

    departures_map = None
    trips_map = None
    if updates_fresh:
        departures_map = {}
        for station in network.stations.values():
            deps = realtime.departures(station, updates, network, now, limit=30)
            stop_ids = set(station.stop_ids)
            for dep in deps:
                dep["crowding"] = crowding.on_arrival(dep["trip"], network, stop_ids)
                dep["length"] = crowding.length(dep["trip"], network)
            key = station_key(station.name)
            departures_map[station.id] = {
                "departures": deps,
                "platforms": crowding.platforms(station, network, now),
                "events": [e for e in events_now if key in e["stops"]],
            }
        trips_map = {
            trip_id: {"stops": realtime.next_stops(tu, network, now)}
            for trip_id, tu in updates.items()
        }

    return vehicles_payload, departures_map, trips_map


class Collector:
    """Orchestre les relevés temps réel, le contexte, le verrou PostgreSQL et les écritures."""

    def __init__(
        self,
        pool: asyncpg.Pool | None,
        redis,
        client: httpx.AsyncClient,
        *,
        clock=time.time,
        sleep=asyncio.sleep,
        data_dir: Path = jobs.DATA,
        ridership=None,
        tam: TamClient | None = None,
        lock: db.CollectorLock | None = None,
    ):
        self.pool = pool
        self.redis = redis
        self.client = client
        self.clock = clock
        self.sleep = sleep
        self.data_dir = data_dir
        self.ridership = ridership if ridership is not None else load_ridership()
        self.context = ctx.Context()
        self.crowding = Crowding(Demand(self.ridership, self.context))
        self.tam = tam if tam is not None else TamClient(client, clock=clock)
        self.lock = lock if lock is not None else (db.CollectorLock(pool) if pool is not None else None)

        self.gtfs_zip: bytes | None = None
        self.tracks: dict[str, bytes | None] = {name: None for name, _ in TRACK_SOURCES}
        self.network: Network | None = None
        self.starts: dict[str, int] = {}
        self.tracker = history.PassageTracker(self.starts)
        self.trains: dict[date, list] = {}
        self.known_events: dict[str, list] = {}
        self._venues_lock = asyncio.Lock()

        # État temps réel en mémoire
        self._vehicles_feed = None
        self._vehicles_ok_at = float("-inf")
        self._trip_updates: dict | None = None
        self._trip_updates_ok_at = float("-inf")
        self._alerts_feed = None
        self._alerts_ok_at = float("-inf")

        # Suivi réseau/partitions/verrou/erreurs
        self._saved_lines: set[str] = set()
        self._published_day: date | None = None
        self._published_network: Network | None = None
        self._ensured_days: set[date] = set()
        self._job_ok: dict[str, bool] = {}
        self._lock_state = "none"
        self._lock_check_mutex = asyncio.Lock()
        self._lock_lost = asyncio.Event()
        self._shutdown = asyncio.Event()

        # Files bornées pour les écritures PostgreSQL en cas de panne de la base
        self._pending_trips: deque = deque(maxlen=MAX_PENDING_TRIPS)
        self._pending_passages: deque = deque(maxlen=MAX_PENDING_PASSAGES)
        self._pending_positions: deque = deque(maxlen=MAX_PENDING_POSITIONS)
        self._network_dirty = False

    # ---------- Verrou, battement et état ----------

    async def write_heartbeat(self) -> None:
        if self.redis is None:
            return
        try:
            await live.put(self.redis, live.HEARTBEAT_KEY, self.clock())
        except REDIS_ERRORS as error:
            log.warning("Battement Redis impossible : %r", error)

    async def _save_pause(self, until: float) -> None:
        if self.redis is None:
            return
        remaining = until - self.clock()
        try:
            if remaining <= 0:
                await self.redis.delete(live.PAUSE_KEY)
            else:
                await live.put(self.redis, live.PAUSE_KEY, until, ttl=max(1, math.ceil(remaining)))
        except REDIS_ERRORS as error:
            log.warning("Enregistrement tam:pause impossible : %r", error)

    async def _restore_pause(self) -> None:
        if self.redis is None:
            return
        try:
            paused = await live.get(self.redis, live.PAUSE_KEY)
        except REDIS_ERRORS as error:
            log.warning("Lecture tam:pause impossible : %r", error)
            return
        if isinstance(paused, (int, float)) and not isinstance(paused, bool) and paused > self.clock():
            self.tam.paused_until = max(self.tam.paused_until, float(paused))

    async def _restore_state(self) -> None:
        if self.redis is None:
            return
        try:
            saved = await live.get(self.redis, "state:crowding")
        except (*REDIS_ERRORS, ValueError) as error:
            log.warning("Lecture state:crowding impossible : %r", error)
            return
        if not isinstance(saved, dict):
            return
        now = self.clock()
        try:
            self.crowding.restore(saved.get("crowding"), now)
        except Exception:
            log.warning("État crowding invalide ignoré")
        try:
            self.tracker.restore(saved.get("passages"))
        except Exception:
            log.warning("État passages invalide ignoré")

    async def _save_crowding_state(self) -> None:
        if self.redis is None:
            return
        state = {
            "crowding": self.crowding.dump(),
            "passages": self.tracker.dump(),
        }
        try:
            await live.put(self.redis, "state:crowding", state)
        except REDIS_ERRORS as error:
            log.warning("Écriture state:crowding impossible : %r", error)

    async def check_lock(self) -> str:
        """Vérifie le verrou avant chaque cycle : 'held', 'db_down' ou 'lost'."""
        if self.lock is None:
            self._lock_state = "held"
            return "held"
        async with self._lock_check_mutex:
            if self._lock_lost.is_set():
                return "lost"
            state = await self.lock.verify()
            self._lock_state = state
            if state == "lost":
                log.warning("Verrou PostgreSQL perdu au profit d'un autre collecteur, mise en attente")
                self._lock_lost.set()
            return state

    async def wait_for_lock(self) -> bool:
        """Attend jusqu'à obtenir le verrou PostgreSQL (sans appel externe) ou arrêt demandé."""
        if self.lock is None:
            self._lock_state = "held"
            return True
        while not self._shutdown.is_set():
            await self.write_heartbeat()
            try:
                if await self.lock.acquire():
                    self._lock_state = "held"
                    self._lock_lost.clear()
                    return True
                log.info("Un autre collecteur tient le verrou, nouvel essai dans %d s", LOCK_RETRY_S)
            except DB_ERRORS as error:
                log.warning("PostgreSQL injoignable pour le verrou (%s), nouvel essai dans %d s", short_error(error), LOCK_RETRY_S)
            await self._wait(LOCK_RETRY_S, break_on_lock_lost=False)
        return False

    async def _wait(self, seconds: float, *, break_on_lock_lost: bool = True) -> None:
        """Attend `seconds`, interrompu par l'arrêt ou la perte du verrou."""
        if seconds <= 0:
            return
        sleep_task = asyncio.create_task(self.sleep(seconds))
        waiters = [sleep_task, asyncio.create_task(self._shutdown.wait())]
        if break_on_lock_lost:
            waiters.append(asyncio.create_task(self._lock_lost.wait()))
        try:
            _, pending = await asyncio.wait(
                waiters,
                return_when=asyncio.FIRST_COMPLETED,
            )
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
        finally:
            if not sleep_task.done():
                sleep_task.cancel()

    async def _record_status(
        self,
        job: str,
        started_at: float,
        ok: bool,
        error: str | None = None,
        *,
        continuous: bool,
    ) -> None:
        finished_at = self.clock()
        if self.redis is not None:
            try:
                await live.set_status(self.redis, job, ok, finished_at, error=error)
            except REDIS_ERRORS as err:
                log.warning("Mise à jour status:jobs (%s) impossible : %r", job, err)

        prev = self._job_ok.get(job)
        self._job_ok[job] = ok
        should_log_db = (not continuous) or (prev is not None and prev != ok) or (prev is None and not ok)
        if should_log_db and self.pool is not None and self._lock_state == "held":
            try:
                await db.record_run(
                    self.pool, job, _utc(started_at), _utc(finished_at), ok, error
                )
            except DB_ERRORS as err:
                log.warning("Écriture job_runs (%s) impossible : %r", job, err)

    # ---------- Réseau, documents et partitions ----------

    async def _ensure_day_partitions(self, *days: date) -> None:
        if self.pool is None or self._lock_state != "held":
            return
        for day in days:
            if day in self._ensured_days:
                continue
            await db.ensure_partitions(self.pool, day)
            self._ensured_days.add(day)

    async def _load_tracks(self, *, force: bool = False) -> bool:
        """Charge les tracés depuis `documents` ; télécharge si absents, vieux (> 7 j) ou forcés."""
        now = self.clock()
        changed = False
        for name, url in TRACK_SOURCES:
            stored_info = None
            if self.pool is not None and self._lock_state == "held":
                try:
                    stored_info = await db.load_document_info(self.pool, name)
                except DB_ERRORS as err:
                    log.warning("Lecture document %s impossible : %r", name, err)

            body = stored_info[0] if stored_info else self.tracks.get(name)
            fresh = (
                not force
                and stored_info is not None
                and (now - stored_info[2].timestamp()) < TRACKS_MAX_AGE_S
            )
            if not fresh:
                try:
                    downloaded = await jobs.fetch(self.client, url)
                    json.loads(downloaded)  # valide avant de remplacer
                    body = downloaded
                    changed = True
                    if self.pool is not None and self._lock_state == "held":
                        try:
                            await db.save_document(self.pool, name, body, None, _utc(self.clock()))
                        except DB_ERRORS as err:
                            log.warning("Sauvegarde %s impossible : %r", name, err)
                except Exception as err:
                    log.warning("Téléchargement tracé %s impossible (%s), copie conservée", name, short_error(err))

            if body != self.tracks.get(name):
                changed = True
            self.tracks[name] = body
        return changed

    def _build_network(self, gtfs_zip: bytes) -> tuple[Network, dict[str, int]]:
        net = load_network(
            gtfs_zip,
            self.tracks["tram.json"],
            self.tracks["bus.json"],
            self.tracks["bustram.json"],
        )
        starts = history.trip_starts(gtfs_zip)
        return net, starts

    async def _load_gtfs(self, *, force: bool = False) -> bool:
        """Charge le GTFS TaM depuis `documents` ou via TamClient (avec Last-Modified)."""
        now = self.clock()
        stored_info = None
        if self.pool is not None and self._lock_state == "held":
            try:
                stored_info = await db.load_document_info(self.pool, "gtfs.zip")
            except DB_ERRORS as err:
                log.warning("Lecture gtfs.zip impossible : %r", err)

        if stored_info is not None:
            body, lm, fetched_at = stored_info
            if lm:
                self.tam.remember(sources.GTFS_URL, lm)
            if self.gtfs_zip is None:
                self.gtfs_zip = body
            fresh = not force and (now - fetched_at.timestamp()) < GTFS_MAX_AGE_S
            if fresh:
                return False

        try:
            content = await self.tam.fetch(sources.GTFS_URL, timeout=120)
        except TamPaused as paused:
            await self._save_pause(paused.until)
            raise

        if content is None:
            # 304 : contenu inchangé, on rafraîchit simplement fetched_at.
            if self.gtfs_zip is None:
                self.tam.forget(sources.GTFS_URL)
                raise RuntimeError("304 sans copie locale du GTFS")
            if self.pool is not None and self._lock_state == "held":
                try:
                    await db.save_document(
                        self.pool,
                        "gtfs.zip",
                        self.gtfs_zip,
                        self.tam.last_modified(sources.GTFS_URL),
                        _utc(self.clock()),
                    )
                except DB_ERRORS as err:
                    log.warning("Mise à jour date gtfs.zip impossible : %r", err)
            return False

        # Valide le zip avant d'écraser l'ancien.
        try:
            net, starts = await asyncio.to_thread(self._build_network, content)
        except Exception:
            self.tam.forget(sources.GTFS_URL)
            raise

        self.gtfs_zip = content
        self.network = net
        self.starts = starts
        self.tracker.starts = starts
        self._network_dirty = True
        if self.pool is not None and self._lock_state == "held":
            try:
                await db.save_document(
                    self.pool,
                    "gtfs.zip",
                    content,
                    self.tam.last_modified(sources.GTFS_URL),
                    _utc(self.clock()),
                )
            except DB_ERRORS as err:
                log.warning("Sauvegarde gtfs.zip impossible : %r", err)
        return True

    async def publish_network(self, day: date, *, force: bool = False) -> None:
        """Enregistre lignes/arrêts, courses prévues du jour et documents JSON dérivés."""
        if self.network is None or self.gtfs_zip is None or self.pool is None:
            return
        if self._lock_state != "held":
            return
        if not force and not self._network_dirty and self._published_day == day and self._published_network is self.network:
            return

        now = self.clock()
        lines, stops = await asyncio.to_thread(_network_rows, self.gtfs_zip, self.network)
        planned = await asyncio.to_thread(history.planned_trips, self.gtfs_zip, self.network, day)
        network_doc = _json_bytes(self.network.to_json())
        relief_doc = _json_bytes(await asyncio.to_thread(relief, self.network, self.ridership, day))
        timetable_doc = _json_bytes(
            await asyncio.to_thread(timetable, self.gtfs_zip, self.network, day)
        )

        await db.save_network(self.pool, lines, stops)
        self._saved_lines = set(self.network.lines)
        # Les lignes viennent d'être enregistrées : aucune course prévue n'est orpheline.
        await db.save_planned_trips(self.pool, planned)
        now_utc = _utc(now)
        await db.save_document(self.pool, "network", network_doc, None, now_utc)
        await db.save_document(self.pool, "relief", relief_doc, None, now_utc)
        await db.save_document(self.pool, "timetable", timetable_doc, None, now_utc)
        self._published_day = day
        self._published_network = self.network
        self._network_dirty = False

    async def bootstrap(self) -> bool:
        """Initialise l'état au démarrage : partitions, pause, crowding, réseau (sans appel inutile)."""
        if self.pool is not None:
            try:
                await self._ensure_day_partitions(_utc(self.clock()).date())
                self._saved_lines = await db.load_line_ids(self.pool)
            except DB_ERRORS as err:
                log.warning("Initialisation PostgreSQL différée : %r", err)

        await self._restore_pause()
        await self._restore_state()
        await self._load_tracks(force=False)

        delay = GTFS_RETRY_INITIAL_S
        while not self._shutdown.is_set() and not self._lock_lost.is_set():
            if await self.check_lock() == "lost":
                return False
            await self.write_heartbeat()
            try:
                await self._load_gtfs(force=False)
                if self.network is None and self.gtfs_zip is not None:
                    self.network, self.starts = await asyncio.to_thread(
                        self._build_network, self.gtfs_zip
                    )
                    self.tracker.starts = self.starts
                if self.network is not None:
                    break
            except TamPaused as paused:
                if self.gtfs_zip is not None:
                    self.network, self.starts = await asyncio.to_thread(
                        self._build_network, self.gtfs_zip
                    )
                    self.tracker.starts = self.starts
                    break
                wait_s = max(1.0, paused.until - self.clock())
                log.warning("GTFS indisponible (429), nouvel essai dans %.0f s", wait_s)
                await self._wait(wait_s)
                continue
            except Exception as err:
                if self.gtfs_zip is not None:
                    log.warning("Téléchargement GTFS impossible (%s), copie en base utilisée", short_error(err))
                    self.network, self.starts = await asyncio.to_thread(
                        self._build_network, self.gtfs_zip
                    )
                    self.tracker.starts = self.starts
                    break
                log.warning("Aucune version du GTFS disponible (%s), nouvel essai dans %d s", short_error(err), delay)
                await self._wait(delay)
                delay = min(GTFS_RETRY_MAX_S, delay * 2)

        if self.network is None:
            return False

        # Publie les documents dérivés si absents ou pas encore générés pour ce jour.
        today = service_time(self.clock())[0]
        if self.pool is not None and self._lock_state == "held":
            try:
                need_docs = False
                for doc_name in ("network", "relief", "timetable"):
                    info = await db.load_document_info(self.pool, doc_name)
                    if info is None:
                        need_docs = True
                        break
                    if doc_name in ("relief", "timetable"):
                        try:
                            if json.loads(info[0]).get("date") != today.isoformat():
                                need_docs = True
                                break
                        except ValueError:
                            need_docs = True
                            break
                if need_docs or not self._saved_lines or self._network_dirty:
                    await self.publish_network(today, force=True)
                else:
                    self._published_day = today
                    self._published_network = self.network
            except DB_ERRORS as err:
                log.warning("Publication initiale du réseau différée : %r", err)
                self._network_dirty = True

        return True

    # ---------- Écritures PostgreSQL résilientes ----------

    async def _save_trips_safe(self, rows: list) -> None:
        if not rows or self.pool is None:
            return
        valid = [row for row in rows if row[2] in self._saved_lines]
        dropped = len(rows) - len(valid)
        if dropped:
            unknown = sorted({row[2] for row in rows if row[2] not in self._saved_lines})
            log.warning("%d course(s) écartée(s) pour ligne inconnue : %s", dropped, ", ".join(unknown))
        if not valid:
            return
        try:
            await db.save_trips(self.pool, valid)
        except asyncpg.ForeignKeyViolationError:
            # Synchronise les lignes connues en base et réessaie sans perdre les courses valides.
            self._saved_lines = await db.load_line_ids(self.pool)
            filtered = [row for row in valid if row[2] in self._saved_lines]
            if filtered:
                await db.save_trips(self.pool, filtered)

    async def flush_pending(self) -> bool:
        """Vide les files d'attente PostgreSQL ; conserve tout ce qui échoue."""
        if self.pool is None or self._lock_state != "held":
            return False
        try:
            today_utc = _utc(self.clock()).date()
            days_needed = {today_utc}
            for row in self._pending_passages:
                days_needed.add(row[0])
            for row in self._pending_positions:
                days_needed.add(row[0].date())
            await self._ensure_day_partitions(*sorted(days_needed))

            today_service = service_time(self.clock())[0]
            if self._network_dirty or self._published_day != today_service:
                await self.publish_network(today_service)

            if self._pending_trips:
                batch = list(self._pending_trips)
                await self._save_trips_safe(batch)
                for _ in range(len(batch)):
                    self._pending_trips.popleft()

            if self._pending_passages:
                batch = list(self._pending_passages)
                await db.save_passages(self.pool, batch)
                for _ in range(len(batch)):
                    self._pending_passages.popleft()

            if self._pending_positions:
                batch = list(self._pending_positions)
                await db.save_positions(self.pool, batch)
                for _ in range(len(batch)):
                    self._pending_positions.popleft()
            return True
        except DB_ERRORS as err:
            log.warning("Écriture PostgreSQL reportée (%s) ; file conservée", short_error(err))
            return False

    # ---------- Tâches continues ----------

    async def tick_live(self) -> float:
        """Un cycle tam-live : positions + prévisions -> simulation -> Redis + PostgreSQL."""
        started = self.clock()
        await self.write_heartbeat()
        lock_state = await self.check_lock()
        if lock_state == "lost":
            return LOCK_RETRY_S
        if self.network is None:
            return LIVE_PERIOD_S

        vehicles_ok = False
        tu_ok = False
        first_error: str | None = None

        # 1. VehiclePosition.pb
        try:
            raw_v = await self.tam.fetch(sources.VEHICLES_URL, timeout=15)
            now = self.clock()
            if raw_v is None:
                if self._vehicles_feed is not None:
                    self._vehicles_ok_at = now
                    vehicles_ok = True
                else:
                    self.tam.forget(sources.VEHICLES_URL)
                    first_error = "304 sans cache véhicules"
            else:
                try:
                    self._vehicles_feed = _decode_feed(raw_v)
                    self._vehicles_ok_at = now
                    vehicles_ok = True
                except (DecodeError, ValueError) as err:
                    self.tam.forget(sources.VEHICLES_URL)
                    first_error = f"Positions illisibles ({short_error(err)})"
                    log.warning("VehiclePosition.pb illisible : %r", err)
        except TamPaused as paused:
            await self._save_pause(paused.until)
            await self._record_status("tam-live", started, False, short_error(paused), continuous=True)
            return max(1.0, paused.until - self.clock())
        except Exception as err:
            first_error = short_error(err)
            log.warning("VehiclePosition.pb indisponible : %r", err)

        # 2. TripUpdate.pb
        try:
            raw_tu = await self.tam.fetch(sources.TRIP_UPDATES_URL, timeout=15)
            now = self.clock()
            if raw_tu is None:
                if self._trip_updates is not None:
                    self._trip_updates_ok_at = now
                    tu_ok = True
                else:
                    self.tam.forget(sources.TRIP_UPDATES_URL)
                    first_error = first_error or "304 sans cache prévisions"
            else:
                try:
                    feed_tu = _decode_feed(raw_tu)
                    self._trip_updates = realtime.index_trip_updates(feed_tu)
                    self._trip_updates_ok_at = now
                    tu_ok = True
                except (DecodeError, ValueError) as err:
                    self.tam.forget(sources.TRIP_UPDATES_URL)
                    first_error = first_error or f"Prévisions illisibles ({short_error(err)})"
                    log.warning("TripUpdate.pb illisible : %r", err)
        except TamPaused as paused:
            await self._save_pause(paused.until)
            await self._record_status("tam-live", started, False, short_error(paused), continuous=True)
            return max(1.0, paused.until - self.clock())
        except Exception as err:
            first_error = first_error or short_error(err)
            log.warning("TripUpdate.pb indisponible : %r", err)

        now = self.clock()
        vehicles_fresh = self._vehicles_feed is not None and (now - self._vehicles_ok_at) < LIVE_MAX_STALE_S
        updates_fresh = self._trip_updates is not None and (now - self._trip_updates_ok_at) < LIVE_MAX_STALE_S

        night = False
        if vehicles_fresh or updates_fresh:
            feed_for_sim = self._vehicles_feed if vehicles_fresh else None
            updates_for_sim = self._trip_updates if updates_fresh else {}

            vehicles_payload, departures_map, trips_map = await asyncio.to_thread(
                _compute_live_payloads,
                self.crowding,
                self.context,
                self.network,
                feed_for_sim,
                updates_for_sim,
                vehicles_fresh=vehicles_fresh,
                updates_fresh=updates_fresh,
                now=now,
            )

            # Mode nuit : aucun véhicule dans le flux.
            if vehicles_payload is not None and not vehicles_payload["vehicles"]:
                night = True

            # Historique (calculé avant d'écrire state:crowding pour sauver l'état à jour).
            if tu_ok and self._trip_updates is not None:
                new_passages = self.tracker.update(self._trip_updates, now)
                self._pending_passages.extend(new_passages)
            if vehicles_ok and self._vehicles_feed is not None:
                new_positions = history.positions(self._vehicles_feed, self.network, now)
                self._pending_positions.extend(new_positions)
            if vehicles_ok or tu_ok:
                new_trips = history.seen_trips(
                    self._trip_updates if (tu_ok and self._trip_updates is not None) else {},
                    self._vehicles_feed if vehicles_ok else None,
                    self.network,
                    self.starts,
                    now,
                )
                self._pending_trips.extend(new_trips)

            # Écriture Redis (une panne Redis ne bloque pas PostgreSQL).
            ttl = NIGHT_TTL_S if night else None
            if self.redis is not None:
                try:
                    if vehicles_payload is not None:
                        await live.put(self.redis, "live:vehicles", vehicles_payload, ttl=ttl)
                    if departures_map is not None:
                        await live.put_map(self.redis, "live:departures", departures_map, ttl=ttl)
                    if trips_map is not None:
                        await live.put_map(self.redis, "live:trips", trips_map, ttl=ttl)
                except REDIS_ERRORS as err:
                    log.warning("Écriture Redis temps réel impossible : %r", err)
                await self._save_crowding_state()

            # Écriture PostgreSQL (file bornée conservée en cas de panne).
            await self.flush_pending()

        ok = vehicles_ok and tu_ok
        await self._record_status("tam-live", started, ok, None if ok else first_error, continuous=True)

        if night:
            return float(NIGHT_PERIOD_S)
        last_lm = self.tam.last_modified_at(sources.VEHICLES_URL) or self.tam.last_modified_at(
            sources.TRIP_UPDATES_URL
        )
        return next_delay(last_lm, self.clock(), period=LIVE_PERIOD_S, minimum=LIVE_MINIMUM_S)

    async def tick_alerts(self) -> float:
        """Un cycle tam-alertes : Alert.pb -> Redis live:alerts + table PostgreSQL alerts."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return LOCK_RETRY_S
        if self.network is None:
            return float(ALERTS_PERIOD_S)

        try:
            raw = await self.tam.fetch(sources.ALERTS_URL, timeout=15)
        except TamPaused as paused:
            await self._save_pause(paused.until)
            await self._record_status("tam-alertes", started, False, short_error(paused), continuous=True)
            return max(1.0, paused.until - self.clock())
        except Exception as err:
            await self._record_status("tam-alertes", started, False, short_error(err), continuous=True)
            return float(ALERTS_PERIOD_S)

        now = self.clock()
        if raw is None:
            if self._alerts_feed is None:
                self.tam.forget(sources.ALERTS_URL)
                await self._record_status("tam-alertes", started, False, "304 sans cache alertes", continuous=True)
                return float(ALERTS_PERIOD_S)
            self._alerts_ok_at = now
        else:
            try:
                self._alerts_feed = _decode_feed(raw)
                self._alerts_ok_at = now
            except (DecodeError, ValueError) as err:
                self.tam.forget(sources.ALERTS_URL)
                await self._record_status("tam-alertes", started, False, short_error(err), continuous=True)
                return float(ALERTS_PERIOD_S)

        items = realtime.alerts(self._alerts_feed, self.network, now)
        if self.redis is not None:
            try:
                await live.put(self.redis, "live:alerts", items)
            except REDIS_ERRORS as err:
                log.warning("Écriture live:alerts impossible : %r", err)

        if self.pool is not None and self._lock_state == "held" and items:
            rows = [
                (
                    item["id"],
                    item["text"],
                    item["lines"],
                    _utc(item["start"]) if item["start"] else None,
                    _utc(item["end"]) if item["end"] else None,
                )
                for item in items
            ]
            try:
                await db.save_alerts(self.pool, rows, _utc(now))
            except DB_ERRORS as err:
                log.warning("Écriture alerts PostgreSQL impossible : %r", err)

        await self._record_status("tam-alertes", started, True, None, continuous=True)
        return float(ALERTS_PERIOD_S)

    async def tick_sncf_delays(self) -> None:
        """Applique les retards SNCF aux horaires prévus du jour."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return
        today = service_time(self.clock())[0]
        try:
            if today not in self.trains:
                self.trains = {
                    today: await jobs.load_sncf_schedule(
                        self.client, today, data_dir=self.data_dir, clock=self.clock
                    )
                }
            scheduled = self.trains[today]
            try:
                trains = await jobs.apply_sncf_delays(self.client, scheduled)
            except Exception as err:
                log.warning("Retards SNCF indisponibles, horaires prévus utilisés : %r", err)
                await asyncio.to_thread(self.context.set_trains, scheduled, today)
                await self._record_status("sncf-retards", started, False, short_error(err), continuous=True)
                return
            await asyncio.to_thread(self.context.set_trains, trains, today)
            await self._record_status("sncf-retards", started, True, None, continuous=True)
        except Exception as err:
            log.warning("Horaires SNCF indisponibles : %r", err)
            await self._record_status("sncf-retards", started, False, short_error(err), continuous=True)

    async def tick_weather(self) -> None:
        """Met à jour la météo horaire en mémoire."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return
        try:
            self.context.weather = await jobs.fetch_weather(self.client)
            await self._record_status("meteo", started, True, None, continuous=True)
        except Exception as err:
            log.warning("Météo indisponible : %r", err)
            await self._record_status("meteo", started, False, short_error(err), continuous=True)

    async def _get_venues(self, *, force: bool = False) -> list:
        async with self._venues_lock:
            return await jobs.load_venues(
                self.client,
                data_dir=self.data_dir,
                max_age_s=0 if force else jobs.VENUES_MAX_AGE_S,
                clock=self.clock,
            )

    def _tram_stations(self) -> list:
        if self.network is None:
            return []
        return jobs.tram_stations(self.network, self.ridership)

    def _merge_events(self) -> None:
        self.context.events = ev.merge_events(*self.known_events.values())

    async def tick_shows(self) -> None:
        """Met à jour les spectacles (OpenAgenda)."""
        started = self.clock()
        if await self.check_lock() == "lost" or self.network is None:
            return
        try:
            venues = await self._get_venues(force=False)
            self.known_events["spectacles"] = await jobs.fetch_shows(
                self.client, venues, self._tram_stations(), self.clock()
            )
            self._merge_events()
            await self._record_status("spectacles", started, True, None, continuous=True)
        except Exception as err:
            log.warning("Spectacles indisponibles : %r", err)
            await self._record_status("spectacles", started, False, short_error(err), continuous=True)

    # ---------- Tâches quotidiennes / hebdomadaires / 30 jours ----------

    async def run_purge(self) -> None:
        """Crée les partitions du jour et purge les vieilles positions et job_runs."""
        started = self.clock()
        if await self.check_lock() != "held" or self.pool is None:
            await self._record_status("purge", started, False, "PostgreSQL indisponible", continuous=False)
            return
        try:
            today = _utc(self.clock()).date()
            await db.ensure_partitions(self.pool, today)
            self._ensured_days.add(today)
            await db.purge(self.pool, today)
            await self._record_status("purge", started, True, None, continuous=False)
        except Exception as err:
            log.warning("Purge impossible : %r", err)
            await self._record_status("purge", started, False, short_error(err), continuous=False)

    async def run_tam_gtfs(self, *, force: bool = True) -> None:
        """Met à jour les horaires TaM et recalcule réseau, courses prévues et documents."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return
        try:
            await self._load_gtfs(force=force)
            if self.network is None and self.gtfs_zip is not None:
                self.network, self.starts = await asyncio.to_thread(
                    self._build_network, self.gtfs_zip
                )
                self.tracker.starts = self.starts
            today = service_time(self.clock())[0]
            await self.publish_network(today, force=True)
            await self._record_status("tam-gtfs", started, True, None, continuous=False)
        except Exception as err:
            log.warning("Mise à jour GTFS TaM impossible (%s), version conservée", short_error(err))
            await self._record_status("tam-gtfs", started, False, short_error(err), continuous=False)

    async def run_sncf_gtfs(self, *, force: bool = True) -> None:
        """Met à jour les horaires SNCF du jour."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return
        today = service_time(self.clock())[0]
        try:
            trains = await jobs.load_sncf_schedule(
                self.client,
                today,
                data_dir=self.data_dir,
                max_age_s=0 if force else jobs.SNCF_MAX_AGE_S,
                clock=self.clock,
            )
            self.trains = {today: trains}
            await asyncio.to_thread(self.context.set_trains, trains, today)
            await self._record_status("sncf-gtfs", started, True, None, continuous=False)
        except Exception as err:
            log.warning("Mise à jour GTFS SNCF impossible : %r", err)
            await self._record_status("sncf-gtfs", started, False, short_error(err), continuous=False)

    async def run_matches(self, *, force: bool = True) -> None:
        """Met à jour les matchs à domicile."""
        started = self.clock()
        if await self.check_lock() == "lost" or self.network is None:
            return
        try:
            venues = await self._get_venues(force=False)
            self.known_events["matchs"] = await jobs.load_matches(
                self.client,
                venues,
                self._tram_stations(),
                data_dir=self.data_dir,
                max_age_s=0 if force else jobs.MATCHES_MAX_AGE_S,
                clock=self.clock,
                sleep=self.sleep,
            )
            self._merge_events()
            await self._record_status("matchs", started, True, None, continuous=False)
        except Exception as err:
            log.warning("Matchs indisponibles : %r", err)
            await self._record_status("matchs", started, False, short_error(err), continuous=False)

    async def run_fairs(self, *, force: bool = True) -> None:
        """Met à jour les marchés et salons."""
        started = self.clock()
        if await self.check_lock() == "lost" or self.network is None:
            return
        try:
            today = service_time(self.clock())[0]
            self.known_events["marchés"] = await jobs.load_fairs(
                self.client,
                self._tram_stations(),
                today,
                data_dir=self.data_dir,
                max_age_s=0 if force else jobs.FAIRS_MAX_AGE_S,
                clock=self.clock,
            )
            self._merge_events()
            await self._record_status("marches", started, True, None, continuous=False)
        except Exception as err:
            log.warning("Marchés indisponibles : %r", err)
            await self._record_status("marches", started, False, short_error(err), continuous=False)

    async def run_tracks(self, *, force: bool = True) -> None:
        """Met à jour les tracés de la Métropole et reconstruit le réseau si modifiés."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return
        try:
            changed = await self._load_tracks(force=force)
            if changed and self.gtfs_zip is not None:
                self.network, self.starts = await asyncio.to_thread(
                    self._build_network, self.gtfs_zip
                )
                self.tracker.starts = self.starts
                self._network_dirty = True
                await self.publish_network(service_time(self.clock())[0], force=True)
            await self._record_status("traces", started, True, None, continuous=False)
        except Exception as err:
            log.warning("Mise à jour tracés impossible : %r", err)
            await self._record_status("traces", started, False, short_error(err), continuous=False)

    async def run_venues(self, *, force: bool = True) -> None:
        """Met à jour les salles et stades (Wikidata + IGN, tous les 30 jours)."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return
        try:
            await self._get_venues(force=force)
            await self._record_status("lieux", started, True, None, continuous=False)
        except Exception as err:
            log.warning("Mise à jour lieux impossible : %r", err)
            await self._record_status("lieux", started, False, short_error(err), continuous=False)

    # ---------- Boucles et arrêt propre ----------

    def build_scheduler(self) -> Scheduler:
        sched = Scheduler(clock=self.clock)
        sched.add_daily("purge", 3, 30, self.run_purge)
        sched.add_daily("tam-gtfs", 4, 0, lambda: self.run_tam_gtfs(force=True))
        sched.add_daily("sncf-gtfs", 4, 15, lambda: self.run_sncf_gtfs(force=True))
        sched.add_daily("matchs", 5, 0, lambda: self.run_matches(force=True))
        sched.add_daily("marches", 6, 0, lambda: self.run_fairs(force=True))
        sched.add_weekly("traces", 0, 4, 30, lambda: self.run_tracks(force=True))
        sched.add_periodic("lieux", VENUES_PERIOD_S, lambda: self.run_venues(force=True))
        return sched

    async def _heartbeat_loop(self) -> None:
        while not self._shutdown.is_set():
            await self.write_heartbeat()
            await self._wait(HEARTBEAT_PERIOD_S, break_on_lock_lost=False)

    async def _loop_dynamic(self, name: str, step) -> None:
        while not self._shutdown.is_set() and not self._lock_lost.is_set():
            try:
                delay = await step()
            except Exception:
                log.exception("Erreur non gérée dans %s", name)
                delay = LIVE_PERIOD_S
            await self._wait(delay)

    async def _loop_fixed(self, name: str, period: float, step) -> None:
        while not self._shutdown.is_set() and not self._lock_lost.is_set():
            try:
                await step()
            except Exception:
                log.exception("Erreur non gérée dans %s", name)
            await self._wait(period)

    async def _scheduler_loop(self) -> None:
        sched = self.build_scheduler()
        while not self._shutdown.is_set() and not self._lock_lost.is_set():
            await sched.run_due()
            deadline = sched.next_deadline()
            wait_s = 60.0 if deadline is None else max(1.0, min(60.0, deadline - self.clock()))
            await self._wait(wait_s)

    async def _startup_context(self) -> None:
        """Recharge le contexte au démarrage en respectant les copies locales de data/."""
        await asyncio.gather(
            self.run_matches(force=False),
            self.run_fairs(force=False),
            return_exceptions=True,
        )

    async def save_state(self) -> None:
        """Sauvegarde l'état en mémoire et tente de vider les files PostgreSQL."""
        await self._save_crowding_state()
        await self.flush_pending()

    def request_shutdown(self) -> None:
        self._shutdown.set()

    async def run(self) -> None:
        """Boucle principale : verrou, démarrage, tâches supervisées, reprise si verrou perdu."""
        # Bat aussi pendant l'attente du verrou et les pauses du démarrage.
        heartbeat = asyncio.create_task(self._heartbeat_loop(), name="heartbeat")
        try:
            while not self._shutdown.is_set():
                if not await self.wait_for_lock():
                    break
                ready = await self.bootstrap()
                if not ready:
                    continue

                # Charge les caches disque matchs/marchés sans bloquer tam-live.
                tasks = [
                    asyncio.create_task(self._loop_dynamic("tam-live", self.tick_live), name="tam-live"),
                    asyncio.create_task(self._loop_dynamic("tam-alertes", self.tick_alerts), name="tam-alertes"),
                    asyncio.create_task(self._loop_fixed("sncf-retards", SNCF_DELAYS_PERIOD_S, self.tick_sncf_delays), name="sncf-retards"),
                    asyncio.create_task(self._loop_fixed("meteo", WEATHER_PERIOD_S, self.tick_weather), name="meteo"),
                    asyncio.create_task(self._loop_fixed("spectacles", SHOWS_PERIOD_S, self.tick_shows), name="spectacles"),
                    asyncio.create_task(self._startup_context(), name="startup-context"),
                    asyncio.create_task(self._scheduler_loop(), name="scheduler"),
                ]

                stop_wait = asyncio.create_task(self._shutdown.wait())
                lost_wait = asyncio.create_task(self._lock_lost.wait())
                try:
                    await asyncio.wait((stop_wait, lost_wait), return_when=asyncio.FIRST_COMPLETED)
                finally:
                    for w in (stop_wait, lost_wait):
                        w.cancel()

                for task in tasks:
                    task.cancel()
                try:
                    await asyncio.wait_for(
                        asyncio.gather(*tasks, return_exceptions=True),
                        timeout=SHUTDOWN_TASK_TIMEOUT_S,
                    )
                except asyncio.TimeoutError:
                    log.warning("Certaines tâches ne se sont pas arrêtées dans le délai imparti")

                if self._shutdown.is_set():
                    try:
                        await asyncio.wait_for(self.save_state(), timeout=SHUTDOWN_SAVE_TIMEOUT_S)
                    except asyncio.TimeoutError:
                        log.warning("Sauvegarde finale interrompue par le délai d'arrêt")
                    break

                # Verrou perdu : on libère proprement et on repart en attente de verrou.
                if self.lock is not None:
                    await self.lock.release()
                self._lock_lost.clear()
        finally:
            heartbeat.cancel()
            if self.lock is not None:
                await self.lock.release()


async def check_health(redis_url: str, *, max_age_s: float = HEARTBEAT_MAX_AGE_S, clock=time.time) -> bool:
    """Vérifie le battement du collecteur dans Redis (utilisé par le healthcheck Docker)."""
    client = live.connect(redis_url, socket_connect_timeout=2.0, socket_timeout=2.0)
    try:
        beat = await live.get(client, live.HEARTBEAT_KEY)
        if not isinstance(beat, (int, float)) or isinstance(beat, bool):
            return False
        return (clock() - float(beat)) <= max_age_s
    except REDIS_ERRORS:
        return False
    finally:
        await client.aclose()


async def _run_cli() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)  # sinon une ligne par appel
    db_url = os.environ.get("DATABASE_URL")
    redis_url = os.environ.get("REDIS_URL")
    if not db_url or not redis_url:
        raise SystemExit("DATABASE_URL et REDIS_URL doivent être définis")

    pool = await db.connect(db_url, min_size=0, max_size=5, timeout=5.0)
    redis = live.connect(redis_url, socket_connect_timeout=3.0, socket_timeout=3.0)
    async with httpx.AsyncClient(timeout=15, follow_redirects=True, headers=jobs.AGENT) as client:
        collector = Collector(pool, redis, client)
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGTERM, signal.SIGINT):
            try:
                loop.add_signal_handler(sig, collector.request_shutdown)
            except NotImplementedError:
                pass
        try:
            await collector.run()
        finally:
            if collector.lock is not None:
                await collector.lock.release()
            await redis.aclose()
            await db.close_pool(pool)


def _check_cli() -> None:
    redis_url = os.environ.get("REDIS_URL")
    if not redis_url:
        raise SystemExit("REDIS_URL doit être défini")
    ok = asyncio.run(check_health(redis_url))
    raise SystemExit(0 if ok else 1)


if __name__ == "__main__":
    if sys.argv[1:] == ["check"]:
        _check_cli()
    elif not sys.argv[1:]:
        asyncio.run(_run_cli())
    else:
        raise SystemExit("Usage : python -m backend.collector [check]")
