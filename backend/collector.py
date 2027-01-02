"""Collecteur unique : interroge les sources externes, publie dans Redis et archive dans PostgreSQL."""

import asyncio
import csv
import functools
import io
import json
import logging
import math
import os
import signal
import sys
import time
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone

import asyncpg
import httpx
import redis.asyncio as aioredis
from google.protobuf.message import DecodeError

from . import catalog, context as ctx
from . import db, events as ev, habits, history, jobs, live, parameters, planned, punctuality, realtime, sources
from .accuracy import Accuracy
from .crowding import CANCELED, Crowding
from .download import MAX_GTFS_BYTES, https_only, open_zip
from .gtfs import Network, check_tracks, load_network
from .relief import relief
from .ridership import PARIS, Demand, load_ridership, service_time, station_key
from .tam import TamClient, TamPaused, next_delay
from .timetable import timetable

log = logging.getLogger(__name__)

LIVE_MAX_STALE_S = 300
LIVE_PERIOD_S = 30
LIVE_RETRY_S = 10  # publication en retard : revenir une fois, sans attendre la suivante
NIGHT_PERIOD_S = 300
NIGHT_TTL_S = 660
ALERTS_PERIOD_S = 300
PARAMETERS_PERIOD_S = 300
SNCF_DELAYS_PERIOD_S = 300
LIVE_SUMMARY_S = 300  # résumé de tam-live dans le journal
WEATHER_PERIOD_S = 3600
SHOWS_PERIOD_S = 6 * 3600
GTFS_MAX_AGE_S = 24 * 3600
FILL_DAYS = 30  # le GTFS de la TaM garde environ un mois d'horaires passés
HABIT_DAYS = 7  # jours complets dont on apprend l'allure des trams : une semaine entière
TRACKS_MAX_AGE_S = 7 * 86400
VENUES_PERIOD_S = 30 * 86400
RETRY_DELAYS_S = (5 * 60, 15 * 60, 60 * 60)
EVENT_SOURCES = ("matchs", "spectacles", "marches")
LOCK_RETRY_S = 15
ORDERS_PERIOD_S = 5  # relecture des ordres de `backend.jobctl`
PAUSED_WAIT_S = 3600  # sauf reprise ou lancement demandé
HEARTBEAT_PERIOD_S = 30
HEARTBEAT_MAX_AGE_S = 120
GTFS_RETRY_INITIAL_S = 5
GTFS_RETRY_MAX_S = 300
PURGE_RETRY_S = 3600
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
DATA_ERRORS = db.DATA_ERRORS
REDIS_ERRORS = (aioredis.RedisError, OSError, asyncio.TimeoutError)


def _utc(timestamp: float) -> datetime:
    return datetime.fromtimestamp(timestamp, timezone.utc)


def _utc_or_none(timestamp: float | None) -> datetime | None:
    try:
        return _utc(timestamp) if timestamp else None
    except (ValueError, OverflowError, OSError):
        return None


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
    if isinstance(error, (httpx.TimeoutException, TimeoutError)):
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

    def reschedule(self, name: str, delay_s: float) -> None:
        """Rapproche la prochaine exécution d'une tâche (par ex. nouvel essai après échec)."""
        target = self.clock() + delay_s
        for task in self.tasks:
            if task.name == name:
                task.next_run = min(task.next_run, target)

    async def run_due(self) -> list[str]:
        """Exécute toutes les tâches arrivées à échéance et reprogramme chacune."""
        ran = []
        now = self.clock()
        for task in self.due(now):
            task.next_run = task.compute_next(now)
            ran.append(task.name)
            try:
                retry_delay = await task.run()
            except Exception:
                log.exception("Échec inattendu de la tâche planifiée %s", task.name)
                continue
            if not isinstance(retry_delay, bool) and isinstance(retry_delay, (int, float)) and retry_delay > 0:
                task.next_run = min(task.next_run, self.clock() + retry_delay)
        return ran


def _network_rows(gtfs_zip: bytes, network: Network) -> tuple[list, list]:
    """Lignes et tous les quais référencés (avec leur station_id) pour `db.save_network`."""
    coords: dict[str, tuple[float, float]] = {}
    with open_zip(gtfs_zip) as archive:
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


def follows_parameters(job):
    """Refait les calculs d'une tâche dont les paramètres ont changé pendant qu'elle attendait."""

    @functools.wraps(job)
    async def run(self, *args, **kwargs):
        before = self.params
        result = await job(self, *args, **kwargs)
        async with self._params_lock:
            if self.params != before:
                await self._apply_parameters(before, self.params)
        return result

    return run


def _weather_params_changed(old: parameters.ContextParams, new: parameters.ContextParams) -> bool:
    return (
        old.rain,
        old.heavy_rain,
        old.heat,
        old.storm,
        old.rain_mm,
        old.heavy_rain_mm,
        old.heat_c,
        old.storm_kmh,
    ) != (
        new.rain,
        new.heavy_rain,
        new.heat,
        new.storm,
        new.rain_mm,
        new.heavy_rain_mm,
        new.heat_c,
        new.storm_kmh,
    )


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
    params: parameters.Parameters = parameters.DEFAULTS,
    learned: habits.Habits | None = None,
    accuracy: Accuracy | None = None,
) -> tuple[dict | None, dict | None, dict | None]:
    """Exécute Crowding.refresh puis prépare les structures Redis (thread-safe)."""
    lengths = {
        e.vehicle.trip.trip_id: (params.model_of(e.vehicle.vehicle.id) or {}).get("length")
        for e in (feed.entity if feed else ())
        if e.HasField("vehicle")
    }
    crowding.refresh(updates, network, realtime.event_time, lengths, now, params=params, context=context)
    ridership = crowding.demand.ridership
    events_now = context.current_events(ridership, now, params=params)

    vehicles_payload = None
    if vehicles_fresh and feed is not None:
        v_list = realtime.vehicles(
            feed, updates, network, now, model_of=params.model_of, habits=learned, accuracy=accuracy
        )
        for vehicle in v_list:
            vehicle["crowding"] = crowding.on_board(vehicle["trip"], now)
            vehicle["why"] = crowding.why_on_board(vehicle["trip"], network, now)
        vehicles_payload = {
            "time": feed.header.timestamp,
            "vehicles": v_list,
            "events": events_now,
            "conditions": jobs.conditions(ridership, context, now, params=params),
        }

    departures_map = None
    trips_map = None
    if updates_fresh:
        departures_map = {}
        silent = planned.silent_calls(updates, network, now)
        for station in network.stations.values():
            deps = realtime.by_place(
                station,
                lambda place: planned.complete(
                    realtime.departures(place, updates, network, now, limit=30), place, silent, network, limit=30
                ),
                limit=30,
            )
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
        if accuracy is not None:
            try:
                for trip_id, entry in trips_map.items():
                    points = accuracy.recent(trip_id)
                    if points:
                        entry["accuracy"] = points
            except Exception:
                # La précision ne doit jamais empêcher de publier le direct.
                log.exception("Précision des courses impossible à ajouter au direct")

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
        ridership=None,
        tam: TamClient | None = None,
        lock: db.CollectorLock | None = None,
        backup_required: bool = False,
    ):
        self.pool = pool
        self.redis = redis
        self.client = client
        self.clock = clock
        self.sleep = sleep
        self.ridership = ridership if ridership is not None else load_ridership()
        self.params: parameters.Parameters = parameters.DEFAULTS
        self._param_warnings: dict[str, str] = {}
        self.context = ctx.Context()
        self.crowding = Crowding(Demand(self.ridership, self.context))
        self.backup_required = backup_required  # pas de purge sans sauvegarde récente
        self.tam = tam if tam is not None else TamClient(client, clock=clock)
        self.lock = lock if lock is not None else (db.CollectorLock(pool) if pool is not None else None)

        self.gtfs_zip: bytes | None = None
        self.tracks: dict[str, bytes | None] = {name: None for name, _ in TRACK_SOURCES}
        self.network: Network | None = None
        self.starts: dict[str, int] = {}
        self.tracker = history.PassageTracker(self.starts)
        self.habits: habits.Habits | None = None  # None : trajectoires d'après les seules prévisions
        self.accuracy = Accuracy()
        self.trains: dict[date, list] = {}
        self._sncf_feed = None
        self._sncf_feed_day: date | None = None
        self.known_events: dict[str, list] = {}
        self._venues: list[ev.Venue] = []
        self._venues_retry_at = float("-inf")
        self._venues_lock = asyncio.Lock()
        self._sncf_lock = asyncio.Lock()
        self._params_lock = asyncio.Lock()
        self._doc_cache: dict[str, tuple[bytes, float]] = {}
        self._failures: dict[str, int] = {}
        self._trains_delays_day: date | None = None
        self._fairs_day: date | None = None
        self._context_day: date | None = None
        self._scheduler: Scheduler | None = None

        # État temps réel en mémoire
        self._vehicles_feed = None
        self._live_retried = False  # une seule relance par publication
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
        self._catalog_saved = False
        self._pending_states: dict[str, tuple] = {}  # dernier état des tâches, pas encore écrit en base
        self._saved_next_runs: dict[str, float] = {}
        self._paused: set[str] = set()
        self._ordered: set[str] = set()  # demandées par `backend.jobctl`, pas encore lancées
        self._active: set[str] = set()  # en cours, hors passages ordinaires des boucles
        self._job_locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)
        self._wakes: dict[str, asyncio.Event] = defaultdict(asyncio.Event)
        self._live_since = clock()  # début de la période du prochain résumé
        self._live_runs = {True: 0, False: 0}  # collectes réussies et en échec depuis ce début
        self._live_vehicles = 0
        self._lock_state = "none"
        self._lock_check_mutex = asyncio.Lock()
        self._lock_lost = asyncio.Event()
        self._shutdown = asyncio.Event()

        # Files bornées pour les écritures PostgreSQL en cas de panne de la base
        self._pending_trips: deque = deque(maxlen=MAX_PENDING_TRIPS)
        self._pending_passages: deque = deque(maxlen=MAX_PENDING_PASSAGES)
        self._pending_positions: deque = deque(maxlen=MAX_PENDING_POSITIONS)
        self._pending_errors: dict[tuple[date, str, bool], list[int]] = {}
        self._pending_docs: dict[str, tuple[bytes, float]] = {}
        self._pending_weather: list | None = None
        self._pending_trains: dict[date, tuple[list, datetime]] = {}
        self._pending_venues: list | None = None
        self._pending_events: dict[str, tuple[list, datetime]] = {}
        self._network_dirty = False
        self._bad_gtfs: bytes | None = None  # copie en base inutilisable, à retélécharger
        self._unpublishable: tuple | None = None  # (réseau, jour) dont les documents ont échoué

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
                    self._live_since = self.clock()  # sans compter l'attente du verrou
                    log.info("Verrou obtenu, la collecte commence")
                    return True
                log.info("Un autre collecteur tient le verrou, nouvel essai dans %d s", LOCK_RETRY_S)
            except DB_ERRORS as error:
                log.warning("PostgreSQL injoignable pour le verrou (%s), nouvel essai dans %d s", short_error(error), LOCK_RETRY_S)
            await self._wait(LOCK_RETRY_S, break_on_lock_lost=False)
        return False

    async def _wait(
        self, seconds: float, *, break_on_lock_lost: bool = True, wake: asyncio.Event | None = None
    ) -> None:
        """Attend `seconds`, interrompu par l'arrêt, la perte du verrou ou `wake`."""
        if seconds <= 0:
            return
        sleep_task = asyncio.create_task(self.sleep(seconds))
        waiters = [sleep_task, asyncio.create_task(self._shutdown.wait())]
        if break_on_lock_lost:
            waiters.append(asyncio.create_task(self._lock_lost.wait()))
        if wake is not None:
            waiters.append(asyncio.create_task(wake.wait()))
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
        at: float | None = None,
    ) -> None:
        finished_at = self.clock() if at is None else at
        if self.redis is not None:
            try:
                await live.set_status(self.redis, job, ok, finished_at, error=error)
            except REDIS_ERRORS as err:
                log.warning("Mise à jour status:jobs (%s) impossible : %r", job, err)

        # Une copie encore fraîche garde sa date : rien n'a tourné, donc pas de durée.
        took_s = finished_at - started_at if finished_at >= started_at else None
        self._pending_states[job] = (job, _utc(finished_at), took_s, ok, error)
        await self._flush_job_states()

        prev = self._job_ok.get(job)
        self._job_ok[job] = ok
        self._log_run(job, prev, ok, error, self.clock() - started_at, continuous)
        should_log_db = (not continuous) or (prev is not None and prev != ok) or (prev is None and not ok)
        if should_log_db and self.pool is not None and self._lock_state == "held":
            try:
                await db.record_run(
                    self.pool, job, _utc(started_at), _utc(finished_at), ok, error
                )
            except DB_ERRORS as err:
                log.warning("Écriture job_runs (%s) impossible : %r", job, err)

    async def _flush_job_states(self) -> None:
        """Écrit l'état des tâches ; en cas de panne, il part avec le prochain."""
        pool = self._active_pool()
        if pool is None:
            return
        states = dict(self._pending_states)
        try:
            if not self._catalog_saved:
                await db.save_catalog(pool, catalog.JOBS)
                self._catalog_saved = True
            await db.save_job_states(pool, list(states.values()))
        except DB_ERRORS as err:
            log.debug("État des tâches non enregistré : %r", err)
            return
        for job, state in states.items():
            if self._pending_states.get(job) is state:
                del self._pending_states[job]

    async def _save_next_runs(self, sched: Scheduler) -> None:
        """Publie les prochaines échéances quand elles changent."""
        pool = self._active_pool()
        next_runs = {task.name: task.next_run for task in sched.tasks}
        if pool is None or not self._catalog_saved or next_runs == self._saved_next_runs:
            return
        try:
            await db.save_next_runs(pool, {name: _utc(at) for name, at in next_runs.items()})
            self._saved_next_runs = next_runs
        except DB_ERRORS as err:
            log.debug("Prochaines exécutions non enregistrées : %r", err)

    def _log_run(
        self, job: str, prev: bool | None, ok: bool, error: str | None, took_s: float, continuous: bool
    ) -> None:
        """Journalise les changements d'état et les tâches ponctuelles, pas chaque collecte réussie."""
        if not ok:
            if prev is not False:
                log.warning("%s : en échec (%s)", job, error or "cause inconnue")
        elif prev is False:
            log.info("%s : rétablie", job)
        elif prev is None or not continuous:
            log.info("%s : réussie en %.1f s", job, took_s)
        if job == "tam-live":
            self._live_runs[ok] += 1
            self._summarize_live()

    def _summarize_live(self) -> None:
        """Un résumé toutes les 5 min : un journal muet signale alors un vrai blocage."""
        elapsed = self.clock() - self._live_since
        if elapsed < LIVE_SUMMARY_S:
            return
        log.info(
            "tam-live : %d réussies, %d en échec en %d min, %d véhicules en circulation",
            self._live_runs[True], self._live_runs[False], round(elapsed / 60), self._live_vehicles,
        )
        self._live_since = self.clock()
        self._live_runs = {True: 0, False: 0}

    def _active_pool(self) -> asyncpg.Pool | None:
        return self.pool if (self.pool is not None and self._lock_state == "held") else None

    def _fail_delay(self, job: str, normal_period_s: float) -> float:
        """Attente croissante après échec (5, 15 puis 60 min), bornée par la période normale."""
        count = self._failures.get(job, 0) + 1
        self._failures[job] = count
        step = RETRY_DELAYS_S[min(count - 1, len(RETRY_DELAYS_S) - 1)]
        return float(min(step, normal_period_s))

    def _reset_failures(self, job: str) -> None:
        self._failures[job] = 0

    def _remaining_delay(self, fetched_at: float, period_s: float) -> float:
        remaining = period_s - (self.clock() - fetched_at)
        return float(max(1.0, min(period_s, remaining)))

    def _queue_doc_if_needed(self, name: str, res: jobs.Stored) -> None:
        if res.downloaded and not res.persisted and name in self._doc_cache:
            self._pending_docs[name] = self._doc_cache[name]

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

            if stored_info is not None:
                try:
                    await asyncio.to_thread(check_tracks, stored_info[0])
                except Exception as err:
                    log.warning("Copie en base de %s inutilisable (%s), ignorée", name, short_error(err))
                    stored_info = None

            body = stored_info[0] if stored_info else self.tracks.get(name)
            fresh = (
                not force
                and stored_info is not None
                and ("traces" in self._paused or (now - stored_info[2].timestamp()) < TRACKS_MAX_AGE_S)
            )
            if not fresh:
                try:
                    downloaded = await jobs.fetch(self.client, url)
                    await asyncio.to_thread(check_tracks, downloaded, body)  # avant de remplacer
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

    def _build_network(
        self, gtfs_zip: bytes, tracks: dict[str, bytes | None] | None = None
    ) -> tuple[Network, dict[str, int]]:
        tracks = self.tracks if tracks is None else tracks
        net = load_network(
            gtfs_zip,
            tracks.get("tram.json"),
            tracks.get("bus.json"),
            bustram_geojson=tracks.get("bustram.json"),
        )
        starts = history.trip_starts(gtfs_zip)
        return net, starts

    async def _use_gtfs_copy(self) -> bool:
        """Construit le réseau depuis la copie du GTFS, sans les tracés si ce sont eux qui échouent."""
        if self.gtfs_zip is None:
            return False
        for tracks in (self.tracks, {}):
            try:
                self.network, self.starts = await asyncio.to_thread(
                    self._build_network, self.gtfs_zip, tracks
                )
            except Exception as err:
                log.warning(
                    "Copie du GTFS inutilisable %s tracés : %r", "avec les" if tracks else "même sans", err
                )
                continue
            self.tracker.starts = self.starts
            return True
        self._bad_gtfs, self.gtfs_zip = self.gtfs_zip, None
        self.tam.forget(sources.GTFS_URL)
        return False

    async def _load_gtfs(self, *, force: bool = False) -> bool:
        """Charge le GTFS TaM depuis `documents` ou via TamClient (avec Last-Modified)."""
        now = self.clock()
        stored_info = None
        if self.pool is not None and self._lock_state == "held":
            try:
                stored_info = await db.load_document_info(self.pool, "gtfs.zip")
            except DB_ERRORS as err:
                log.warning("Lecture gtfs.zip impossible : %r", err)

        if stored_info is not None and stored_info[0] != self._bad_gtfs:
            body, lm, fetched_at = stored_info
            if lm:
                self.tam.remember(sources.GTFS_URL, lm)
            if self.gtfs_zip is None:
                self.gtfs_zip = body
            fresh = not force and ("tam-gtfs" in self._paused or (now - fetched_at.timestamp()) < GTFS_MAX_AGE_S)
            if fresh:
                return False

        try:
            content = await self.tam.fetch(
                sources.GTFS_URL, timeout=120, max_bytes=MAX_GTFS_BYTES, total_s=300
            )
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
            await self._derive(content, net, service_time(self.clock())[0])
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

    async def _derive(self, gtfs_zip: bytes, network: Network, day: date) -> tuple:
        """Tout ce que l'on publie d'un GTFS ; échoue si une partie du fichier est inutilisable."""
        lines, stops = await asyncio.to_thread(_network_rows, gtfs_zip, network)
        planned = await asyncio.to_thread(history.planned_trips, gtfs_zip, network, day)
        network_doc = _json_bytes(network.to_json())
        relief_doc = _json_bytes(
            await asyncio.to_thread(relief, network, self.ridership, day, self.params.ridership)
        )
        timetable_doc = _json_bytes(await asyncio.to_thread(timetable, gtfs_zip, network, day))
        schedule_doc = _json_bytes(
            await asyncio.to_thread(punctuality.tram_schedule, gtfs_zip, network, day)
        )
        return lines, stops, planned, network_doc, relief_doc, timetable_doc, schedule_doc

    async def publish_network(self, day: date, *, force: bool = False) -> None:
        """Enregistre lignes/arrêts, courses prévues du jour et documents JSON dérivés."""
        if self.network is None or self.gtfs_zip is None or self.pool is None:
            return
        if self._lock_state != "held":
            return
        if not force and not self._network_dirty and self._published_day == day and self._published_network is self.network:
            return

        now = self.clock()
        lines, stops, planned, network_doc, relief_doc, timetable_doc, schedule_doc = await self._derive(
            self.gtfs_zip, self.network, day
        )

        await db.save_network(self.pool, lines, stops)
        self._saved_lines = set(self.network.lines)
        # Les lignes viennent d'être enregistrées : aucune course prévue n'est orpheline.
        await db.save_planned_trips(self.pool, planned)
        now_utc = _utc(now)
        await db.save_document(self.pool, "network", network_doc, None, now_utc)
        await db.save_document(self.pool, "relief", relief_doc, None, now_utc)
        await db.save_document(self.pool, "timetable", timetable_doc, None, now_utc)
        await db.save_document(self.pool, "tram_schedule", schedule_doc, None, now_utc)
        self._published_day = day
        self._published_network = self.network
        self._network_dirty = False

    async def run_parameters(self, *, recompute: bool = True) -> bool:
        """Relit les paramètres en base ; recalcule sans appel externe si quelque chose change."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return False
        if self.pool is None:
            return False
        if self._lock_state != "held":
            await self._record_status(
                "parametres", started, False, "PostgreSQL indisponible", continuous=True
            )
            return False

        try:
            now_dt = _utc(self.clock())
            rows = await db.load_parameters(self.pool, now_dt)
        except DB_ERRORS as err:
            log.warning(
                "Lecture des paramètres impossible (%s), dernier instantané conservé",
                short_error(err),
            )
            await self._record_status(
                "parametres", started, False, short_error(err), continuous=True
            )
            return False

        new_params, warnings = parameters.build_parameters(
            vehicles=rows["vehicles"],
            rail_stations=rows["rail_stations"],
            clubs=rows["clubs"],
            settings=rows["settings"],
            now=now_dt,
        )
        parameters.log_warnings(warnings, self._param_warnings)

        async with self._params_lock:
            old_params = self.params
            changed = new_params != old_params
            if changed and recompute:
                await self._apply_parameters(old_params, new_params)
            elif changed:
                self.params = new_params

        await self._record_status("parametres", started, True, None, continuous=True)
        return changed

    async def _apply_parameters(
        self,
        old: parameters.Parameters,
        new: parameters.Parameters,
    ) -> None:
        """Recalcule localement (sans appel externe) ce qui dépend des paramètres modifiés."""
        today = service_time(self.clock())[0]
        pool = self._active_pool()
        now_dt = _utc(self.clock())

        new_weather = None
        if _weather_params_changed(old.context, new.context):
            meteo = await jobs._read_stored(pool, "meteo", self._doc_cache)
            if meteo is not None:
                try:
                    new_weather = ctx.parse_weather(meteo[0], params=new.context)
                except Exception as err:
                    log.warning("Recalcul météo impossible : %r", err)

        rail_source_changed = (
            old.rail_stops != new.rail_stops
            or old.context.train_weights != new.context.train_weights
        )
        rail_timing_changed = (
            old.context.before_train_min != new.context.before_train_min
            or old.context.after_train_min != new.context.after_train_min
        )
        new_scheduled = None
        new_trains = None
        new_rail_state = None
        if rail_source_changed or rail_timing_changed:
            try:
                if rail_source_changed or today not in self.trains:
                    sncf = await jobs._read_stored(pool, "sncf.zip", self._doc_cache)
                    if sncf is not None:
                        new_scheduled = (
                            await asyncio.to_thread(ctx.parse_trains, sncf[0], [today], new)
                        )[today]
                else:
                    new_scheduled = self.trains[today]
                if new_scheduled is not None:
                    if self._sncf_feed is not None and self._sncf_feed_day == today:
                        new_trains = ctx.apply_delays(new_scheduled, self._sncf_feed, CANCELED)
                    else:
                        new_trains = new_scheduled
                    new_rail_state = await asyncio.to_thread(ctx.build_rail, new_trains, today, new)
            except Exception as err:
                log.warning("Recalcul trains impossible : %r", err)

        new_events: dict[str, list] = {}
        loaded_venues: list[ev.Venue] | None = None
        if old.events != new.events and self.network is not None:
            stations = self._tram_stations()
            venues = self._venues
            if not venues:
                lieux_doc = await jobs._read_stored(pool, "lieux", self._doc_cache)
                if lieux_doc is not None:
                    try:
                        loaded_venues = [
                            jobs.load_venue(row)
                            for row in json.loads(lieux_doc[0].decode("utf-8"))
                        ]
                        venues = loaded_venues
                    except Exception as err:
                        log.warning("Lecture lieux pour recalcul événements impossible : %r", err)

            shows_doc = await jobs._read_stored(pool, "spectacles", self._doc_cache)
            if shows_doc is not None and venues:
                try:
                    new_events["spectacles"] = ev.parse_agenda(
                        shows_doc[0], venues, stations, self.clock(), params=new.events
                    )
                except Exception as err:
                    log.warning("Recalcul spectacles impossible : %r", err)

            matches_doc = await jobs._read_stored(pool, "matchs", self._doc_cache)
            if matches_doc is not None:
                try:
                    rows = json.loads(matches_doc[0].decode("utf-8"))
                    new_events["matchs"] = jobs.match_events(
                        rows, venues, stations, self.clock(), new.events
                    )
                except Exception as err:
                    log.warning("Recalcul matchs impossible : %r", err)

            fairs_doc = await jobs._read_stored(pool, "marches", self._doc_cache)
            if fairs_doc is not None:
                try:
                    rows = json.loads(fairs_doc[0].decode("utf-8"))
                    new_events["marches"] = ev.fairs(rows, stations, today, params=new.events)
                except Exception as err:
                    log.warning("Recalcul marchés impossible : %r", err)

        # Bascule atomique en mémoire (aucun await ici) : paramètres et contexte restent cohérents.
        self.params = new
        if loaded_venues is not None and not self._venues:
            self._venues = loaded_venues
        if new_weather is not None:
            self.context.weather = new_weather
        if new_scheduled is not None and new_rail_state is not None:
            self.trains = {today: new_scheduled}
            self.context.set_rail(*new_rail_state)
        if new_events:
            for src, items in new_events.items():
                self.known_events[src] = items
                if src == "marches":
                    self._fairs_day = today
            self._merge_events()

        if rail_source_changed and new_trains is not None:
            await self._save_trains(today, new_trains, now_dt)
        for src, items in new_events.items():
            await self._save_events(src, items, now_dt)
        if old.ridership != new.ridership and self.network is not None and pool is not None:
            try:
                relief_doc = _json_bytes(
                    await asyncio.to_thread(relief, self.network, self.ridership, today, new.ridership)
                )
                await db.save_document(pool, "relief", relief_doc, None, now_dt)
            except DB_ERRORS as err:
                log.warning("Mise à jour document relief reportée (%s)", short_error(err))
                self._network_dirty = True

    async def bootstrap(self) -> bool:
        """Initialise l'état au démarrage : paramètres, partitions, pause, crowding, réseau."""
        if self.pool is not None:
            try:
                # Avant tout téléchargement : une source en pause garde sa copie, même ancienne.
                self._paused = await db.load_paused(self.pool)
                if self._paused:
                    log.info("Tâches en pause : %s", ", ".join(sorted(self._paused)))
                await self._ensure_day_partitions(_utc(self.clock()).date())
                self._saved_lines = await db.load_line_ids(self.pool)
            except DB_ERRORS as err:
                log.warning("Initialisation PostgreSQL différée : %r", err)

        await self.run_parameters(recompute=False)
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
                if self.network is not None or await self._use_gtfs_copy():
                    break
            except TamPaused as paused:
                if await self._use_gtfs_copy():
                    break
                wait_s = max(1.0, paused.until - self.clock())
                log.warning("GTFS indisponible (429), nouvel essai dans %.0f s", wait_s)
                await self._wait(wait_s)
                continue
            except Exception as err:
                if await self._use_gtfs_copy():
                    log.warning("Téléchargement GTFS impossible (%s), copie en base utilisée", short_error(err))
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
                current = _json_bytes(self.network.to_json())
                for doc_name in ("network", "relief", "timetable", "tram_schedule"):
                    info = await db.load_document_info(self.pool, doc_name)
                    # Un réseau différent vient d'une autre version du code : le navigateur doit
                    # placer les rames sur les mêmes tracés que le serveur.
                    if info is None or (doc_name == "network" and info[0] != current):
                        need_docs = True
                        break
                    if doc_name in ("relief", "timetable", "tram_schedule"):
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
            except Exception as err:
                log.error("Horaires TaM impossibles à publier, le direct continue : %r", err)
                self._network_dirty = True
                self._unpublishable = (self.network, today)

        await self.restore_context()
        return True

    async def restore_context(self) -> None:
        """Reconstruit le contexte depuis `documents` au démarrage, sans appel externe."""
        today = service_time(self.clock())[0]
        params = self.params
        pool = self._active_pool()
        docs: dict[str, bytes] = {}
        for name in ("meteo", "sncf.zip", "lieux", "spectacles", "matchs", "marches"):
            entry = await jobs._read_stored(pool, name, self._doc_cache)
            if entry is not None:
                docs[name] = entry[0]

        if "meteo" in docs:
            try:
                self.context.weather = ctx.parse_weather(docs["meteo"], params=params.context)
            except Exception as err:
                log.warning("Document meteo illisible ignoré : %r", err)

        if "sncf.zip" in docs:
            try:
                scheduled = (
                    await asyncio.to_thread(ctx.parse_trains, docs["sncf.zip"], [today], params)
                )[today]
                self.trains = {today: scheduled}
                await asyncio.to_thread(self.context.set_trains, scheduled, today, params)
            except Exception as err:
                log.warning("Document sncf.zip illisible ignoré : %r", err)

        if "lieux" in docs:
            try:
                rows = json.loads(docs["lieux"].decode("utf-8"))
                self._venues = [jobs.load_venue(row) for row in rows]
            except Exception as err:
                log.warning("Document lieux illisible ignoré : %r", err)

        stations = self._tram_stations()
        if "spectacles" in docs and self._venues and self.network is not None:
            try:
                self.known_events["spectacles"] = ev.parse_agenda(
                    docs["spectacles"], self._venues, stations, self.clock(), params=params.events
                )
            except Exception as err:
                log.warning("Document spectacles illisible ignoré : %r", err)

        if "matchs" in docs and self.network is not None:
            try:
                rows = json.loads(docs["matchs"].decode("utf-8"))
                self.known_events["matchs"] = jobs.match_events(
                    rows, self._venues, stations, self.clock(), params.events
                )
            except Exception as err:
                log.warning("Document matchs illisible ignoré : %r", err)

        if "marches" in docs and self.network is not None:
            try:
                rows = json.loads(docs["marches"].decode("utf-8"))
                self.known_events["marches"] = ev.fairs(rows, stations, today, params=params.events)
                self._fairs_day = today
            except Exception as err:
                log.warning("Document marches illisible ignoré : %r", err)

        self._merge_events()
        self._context_day = today

    @follows_parameters
    async def run_service_day(self) -> None:
        """Tâche de 5 h : passe au nouveau jour de service."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return
        try:
            error = await self.refresh_service_day()
        except Exception as err:
            log.warning("Changement de jour de service impossible : %r", err)
            error = short_error(err)
        await self._record_status("jour-service", started, error is None, error, continuous=False)

    async def refresh_service_day(self, day: date | None = None) -> str | None:
        """Recalcule trains et marchés au changement de jour de service (5 h), sans téléchargement.

        Renvoie la première erreur : l'un peut échouer sans empêcher l'autre.
        """
        error = None
        today = service_time(self.clock())[0] if day is None else day
        params = self.params
        pool = self._active_pool()
        now_dt = _utc(self.clock())

        if today not in self.trains:
            sncf = await jobs._read_stored(pool, "sncf.zip", self._doc_cache)
            if sncf is not None:
                try:
                    scheduled = (
                        await asyncio.to_thread(ctx.parse_trains, sncf[0], [today], params)
                    )[today]
                    self.trains = {today: scheduled}
                    await asyncio.to_thread(self.context.set_trains, scheduled, today, params)
                    await self._save_trains(today, scheduled, now_dt)
                except Exception as err:
                    log.warning("Recalcul trains pour %s impossible : %r", today, err)
                    error = f"Trains : {short_error(err)}"

        if self._fairs_day != today and self.network is not None:
            fairs_doc = await jobs._read_stored(pool, "marches", self._doc_cache)
            if fairs_doc is not None:
                try:
                    rows = json.loads(fairs_doc[0].decode("utf-8"))
                    events = ev.fairs(rows, self._tram_stations(), today, params=params.events)
                    self.known_events["marches"] = events
                    self._fairs_day = today
                    self._merge_events()
                    await self._save_events("marches", events, now_dt)
                except Exception as err:
                    log.warning("Recalcul marchés pour %s impossible : %r", today, err)
                    error = error or f"Marchés : {short_error(err)}"

        self._context_day = today
        return error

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

    async def _save_weather(self, rows: list) -> None:
        pool = self._active_pool()
        if pool is None:
            self._pending_weather = rows
            return
        try:
            await db.save_weather(pool, rows)
            self._pending_weather = None
        except DB_ERRORS as err:
            log.warning("Écriture weather reportée (%s)", short_error(err))
            self._pending_weather = rows

    async def _save_trains(self, day: date, trains: list, now_dt: datetime) -> None:
        pool = self._active_pool()
        if pool is None:
            self._pending_trains[day] = (trains, now_dt)
            return
        try:
            await db.save_trains(pool, day, trains, now_dt)
            self._pending_trains.pop(day, None)
        except DB_ERRORS as err:
            log.warning("Écriture trains reportée (%s)", short_error(err))
            self._pending_trains[day] = (trains, now_dt)

    async def _save_venues(self, venues: list) -> None:
        pool = self._active_pool()
        if pool is None:
            self._pending_venues = venues
            return
        try:
            await db.save_venues(pool, venues)
            self._pending_venues = None
        except DB_ERRORS as err:
            log.warning("Écriture venues reportée (%s)", short_error(err))
            self._pending_venues = venues

    async def _save_events(self, source: str, events: list, now_dt: datetime) -> None:
        pool = self._active_pool()
        if pool is None:
            self._pending_events[source] = (events, now_dt)
            return
        try:
            await db.save_events(pool, source, events, now_dt)
            self._pending_events.pop(source, None)
        except DB_ERRORS as err:
            log.warning("Écriture events (%s) reportée (%s)", source, short_error(err))
            self._pending_events[source] = (events, now_dt)

    async def _flush_context_pending(self) -> bool:
        """Vide les écritures de contexte en attente vers PostgreSQL."""
        pool = self._active_pool()
        if pool is None:
            return False

        async def write(name: str, save, *args) -> None:
            """Écrit un lot ; s'il est refusé pour son contenu, il est abandonné et les autres suivent."""
            try:
                await save(pool, *args)
            except DATA_ERRORS as err:
                log.error("Écriture %s refusée, lot abandonné : %r", name, err)

        try:
            for name in list(self._pending_docs):
                body, ts = self._pending_docs[name]
                await write(name, db.save_document, name, body, None, _utc(ts))
                self._pending_docs.pop(name, None)

            if self._pending_weather is not None:
                await write("weather", db.save_weather, self._pending_weather)
                self._pending_weather = None

            for day in list(self._pending_trains):
                await write("trains", db.save_trains, day, *self._pending_trains[day])
                self._pending_trains.pop(day, None)

            if self._pending_venues is not None:
                await write("venues", db.save_venues, self._pending_venues)
                self._pending_venues = None

            for source in list(self._pending_events):
                await write(f"events ({source})", db.save_events, source, *self._pending_events[source])
                self._pending_events.pop(source, None)
            return True
        except DB_ERRORS as err:
            log.warning("Écriture contexte PostgreSQL reportée (%s)", short_error(err))
            return False

    def _new_errors(self) -> list[tuple[str, bool, float]]:
        """Nouveaux écarts de position, avec leur ligne."""
        try:
            trips = self.network.trips
            return [
                (trips[trip].line_id, learned, error)
                for trip, learned, error in self.accuracy.take_new()
                if trip in trips
            ]
        except Exception:
            log.exception("Écarts de position illisibles")
            return []

    def record_errors(self, points, now: float) -> None:
        """Cumule en mémoire les écarts de position par jour de service, ligne et mode."""
        if not points:
            return
        try:
            day = service_time(now)[0]
            for item in points:
                try:
                    line_id, learned, error_m = item
                except (TypeError, ValueError):
                    continue
                if not isinstance(line_id, str) or not line_id:
                    continue
                if not isinstance(error_m, (int, float)) or isinstance(error_m, bool) or not math.isfinite(error_m):
                    continue
                abs_m = abs(error_m)
                rounded = round(error_m)
                key = (day, line_id, bool(learned))
                counts = self._pending_errors.get(key)
                if counts is None:
                    self._pending_errors[key] = [
                        1,
                        abs(rounded),
                        rounded,
                        int(abs_m < 50),
                        int(abs_m > 200),
                    ]
                else:
                    counts[0] += 1
                    counts[1] += abs(rounded)
                    counts[2] += rounded
                    if abs_m < 50:
                        counts[3] += 1
                    elif abs_m > 200:
                        counts[4] += 1
        except Exception:
            log.exception("Cumul des écarts de position impossible")

    def _consume_errors(self, rows: list) -> None:
        """Retire du cumul en mémoire les seuls lots effectivement traités en base."""
        for day, line_id, learned, pts, s_abs, s_m, w50, o200 in rows:
            key = (day, line_id, learned)
            cur = self._pending_errors.get(key)
            if cur is None:
                continue
            cur[0] -= pts
            cur[1] -= s_abs
            cur[2] -= s_m
            cur[3] -= w50
            cur[4] -= o200
            if cur[0] <= 0:
                del self._pending_errors[key]

    async def _flush_position_errors(self) -> bool:
        """Écrit les cumuls d'écarts de position en attente ; ne retire qu'après succès."""
        pool = self._active_pool()
        if pool is None:
            return False
        if not self._pending_errors:
            return True
        batch = [
            (day, line_id, learned, *counts)
            for (day, line_id, learned), counts in self._pending_errors.items()
        ]
        try:
            await self._save_rows(
                "position_errors",
                functools.partial(db.save_position_errors, pool),
                batch,
                on_done=self._consume_errors,
            )
            return True
        except DB_ERRORS as err:
            log.warning("Écriture position_errors reportée (%s) ; cumul conservé", short_error(err))
            return False

    async def _save_rows(self, name: str, save, rows: list, on_done=None) -> None:
        """Écrit un lot ; si PostgreSQL refuse une valeur, isole et abandonne les seules lignes fautives."""
        try:
            await save(rows)
        except DATA_ERRORS as err:
            if len(rows) == 1:
                log.warning("Ligne refusée par PostgreSQL (%s), abandonnée : %r", name, err)
                if on_done is not None:
                    on_done(rows)
                return
            half = len(rows) // 2
            await self._save_rows(name, save, rows[:half], on_done=on_done)
            await self._save_rows(name, save, rows[half:], on_done=on_done)
            return
        if on_done is not None:
            on_done(rows)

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
                if self._unpublishable != (self.network, today_service):
                    try:
                        await self.publish_network(today_service)
                    except DB_ERRORS:
                        raise
                    except Exception as err:
                        # Le recalcul échouerait à chaque cycle : on attend un autre fichier ou jour.
                        log.error("Horaires TaM impossibles à publier : %r", err)
                        self._unpublishable = (self.network, today_service)

            if self._pending_trips:
                batch = list(self._pending_trips)
                await self._save_rows("trips", self._save_trips_safe, batch)
                for _ in range(len(batch)):
                    self._pending_trips.popleft()

            if self._pending_passages:
                batch = list(self._pending_passages)
                await self._save_rows("passages", functools.partial(db.save_passages, self.pool), batch)
                for _ in range(len(batch)):
                    self._pending_passages.popleft()

            if self._pending_positions:
                batch = list(self._pending_positions)
                await self._save_rows("positions", functools.partial(db.save_positions, self.pool), batch)
                for _ in range(len(batch)):
                    self._pending_positions.popleft()

            errors_ok = await self._flush_position_errors()
            context_ok = await self._flush_context_pending()
            return errors_ok and context_ok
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

        today_service = service_time(self.clock())[0]
        if self._context_day != today_service:
            await self.refresh_service_day(today_service)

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
                    if self._live_vehicles and not self._live_retried:
                        self._live_retried = True
                        await self._record_status("tam-live", started, True, continuous=True)
                        return LIVE_RETRY_S
                else:
                    self.tam.forget(sources.VEHICLES_URL)
                    first_error = "304 sans cache véhicules"
            else:
                self._live_retried = False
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
                    realtime.drop_absurd_times(feed_tu, now)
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
            params_snap = self.params
            ctx_snap = self.context.snapshot()

            vehicles_payload, departures_map, trips_map = await asyncio.to_thread(
                _compute_live_payloads,
                self.crowding,
                ctx_snap,
                self.network,
                feed_for_sim,
                updates_for_sim,
                vehicles_fresh=vehicles_fresh,
                updates_fresh=updates_fresh,
                now=now,
                params=params_snap,
                learned=self.habits,
                accuracy=self.accuracy,
            )

            self._live_vehicles = len(vehicles_payload["vehicles"]) if vehicles_payload is not None else 0

            # Mode nuit : aucun véhicule dans le flux.
            if vehicles_payload is not None and not vehicles_payload["vehicles"]:
                night = True

            self.record_errors(self._new_errors(), now)

            # Historique (calculé avant d'écrire state:crowding pour sauver l'état à jour).
            try:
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
            except Exception:
                # L'historique ne doit jamais empêcher de publier le direct.
                log.exception("Historique du cycle impossible à calculer")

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
        return next_delay(last_lm, self.clock())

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
                    _utc_or_none(item["start"]),
                    _utc_or_none(item["end"]),
                )
                for item in items
            ]
            try:
                await db.save_alerts(self.pool, rows, _utc(now))
            except DB_ERRORS as err:
                log.warning("Écriture alerts PostgreSQL impossible : %r", err)

        await self._record_status("tam-alertes", started, True, None, continuous=True)
        return float(ALERTS_PERIOD_S)

    @follows_parameters
    async def tick_sncf_delays(self) -> float:
        """Applique les retards SNCF aux horaires prévus du jour."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return float(LOCK_RETRY_S)
        await self._flush_context_pending()
        today = service_time(self.clock())[0]
        try:
            if today not in self.trains:
                async with self._sncf_lock:
                    if today not in self.trains:
                        scheduled, sncf_res = await jobs.load_sncf_schedule(
                            self._active_pool(),
                            self.client,
                            today,
                            clock=self.clock,
                            cache=self._doc_cache,
                            params=self.params,
                        )
                        self._queue_doc_if_needed("sncf.zip", sncf_res)
                        self.trains = {today: scheduled}
                        if sncf_res.error is not None:
                            await self._record_status(
                                "sncf-gtfs", started, False, short_error(sncf_res.error), continuous=False
                            )
            scheduled = self.trains[today]
            try:
                feed = await jobs.fetch_sncf_delays(self.client)
                self._sncf_feed = feed
                self._sncf_feed_day = today
                scheduled = self.trains.get(today, scheduled)
                trains = ctx.apply_delays(scheduled, feed, CANCELED)
            except Exception as err:
                log.warning("Retards SNCF indisponibles, horaires prévus utilisés : %r", err)
                if self._trains_delays_day != today:
                    await asyncio.to_thread(self.context.set_trains, scheduled, today, self.params)
                await self._record_status("sncf-retards", started, False, short_error(err), continuous=True)
                return self._fail_delay("sncf-retards", SNCF_DELAYS_PERIOD_S)
            await asyncio.to_thread(self.context.set_trains, trains, today, self.params)
            self._trains_delays_day = today
            await self._save_trains(today, trains, _utc(self.clock()))
            self._reset_failures("sncf-retards")
            await self._record_status("sncf-retards", started, True, None, continuous=True)
            return float(SNCF_DELAYS_PERIOD_S)
        except Exception as err:
            log.warning("Horaires SNCF indisponibles : %r", err)
            await self._record_status("sncf-retards", started, False, short_error(err), continuous=True)
            return self._fail_delay("sncf-retards", SNCF_DELAYS_PERIOD_S)

    @follows_parameters
    async def tick_weather(self, *, force: bool = False) -> float:
        """Met à jour la météo horaire en mémoire et en base, en respectant sa fraîcheur."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return float(LOCK_RETRY_S)
        await self._flush_context_pending()
        try:
            params = self.params
            weather, rows, res = await jobs.load_weather(
                self._active_pool(),
                self.client,
                max_age_s=0 if force else jobs.WEATHER_MAX_AGE_S,
                clock=self.clock,
                cache=self._doc_cache,
                params=params,
            )
            self.context.weather = weather
            self._queue_doc_if_needed("meteo", res)
            if res.error is not None:
                await self._record_status(
                    "meteo", started, False, short_error(res.error), continuous=True
                )
                return self._fail_delay("meteo", WEATHER_PERIOD_S)
            if res.downloaded:
                await self._save_weather(rows)
            self._reset_failures("meteo")
            await self._record_status("meteo", started, True, None, continuous=True, at=res.fetched_at)
            return self._remaining_delay(res.fetched_at, WEATHER_PERIOD_S)
        except Exception as err:
            log.warning("Météo indisponible : %r", err)
            await self._record_status("meteo", started, False, short_error(err), continuous=True)
            return self._fail_delay("meteo", WEATHER_PERIOD_S)

    async def _get_venues(self, *, force: bool = False) -> tuple[list[ev.Venue], jobs.Stored]:
        async with self._venues_lock:
            if not force and self.clock() < self._venues_retry_at and self._venues:
                cached = self._doc_cache.get("lieux")
                ts = cached[1] if cached is not None else self.clock()
                return self._venues, jobs.Stored(self._venues, ts, downloaded=False, error=None)
            venues, res = await jobs.load_venues(
                self._active_pool(),
                self.client,
                max_age_s=0 if force else jobs.VENUES_MAX_AGE_S,
                clock=self.clock,
                cache=self._doc_cache,
            )
            self._venues = venues
            self._queue_doc_if_needed("lieux", res)
            if res.error is None:
                self._venues_retry_at = float("-inf")
                if res.downloaded:
                    await self._save_venues(venues)
            return venues, res

    def _tram_stations(self) -> list:
        if self.network is None:
            return []
        return jobs.tram_stations(self.network, self.ridership)

    def _merge_events(self) -> None:
        self.context.events = ev.merge_events(
            *(self.known_events.get(src, ()) for src in EVENT_SOURCES)
        )

    @follows_parameters
    async def tick_shows(self, *, force: bool = False) -> float:
        """Met à jour les spectacles (OpenAgenda) en respectant leur fraîcheur."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return float(LOCK_RETRY_S)
        if self.network is None:
            return float(SHOWS_PERIOD_S)
        await self._flush_context_pending()
        try:
            try:
                venues, venues_res = await self._get_venues(force=False)
                if venues_res.error is not None:
                    retry = self._fail_delay("lieux", jobs.VENUES_MAX_AGE_S)
                    self._venues_retry_at = self.clock() + retry
                    await self._record_status(
                        "lieux", started, False, short_error(venues_res.error), continuous=False
                    )
                    if self._scheduler is not None:
                        self._scheduler.reschedule("lieux", retry)
            except Exception as err:
                retry = self._fail_delay("lieux", jobs.VENUES_MAX_AGE_S)
                self._venues_retry_at = self.clock() + retry
                await self._record_status("lieux", started, False, short_error(err), continuous=False)
                if self._scheduler is not None:
                    self._scheduler.reschedule("lieux", retry)
                raise

            events, res = await jobs.load_shows(
                self._active_pool(),
                self.client,
                venues,
                self._tram_stations(),
                max_age_s=0 if force else jobs.SHOWS_MAX_AGE_S,
                clock=self.clock,
                cache=self._doc_cache,
                params=self.params,
            )
            self.known_events["spectacles"] = events
            self._merge_events()
            self._queue_doc_if_needed("spectacles", res)
            if res.error is not None:
                await self._record_status(
                    "spectacles", started, False, short_error(res.error), continuous=True
                )
                return self._fail_delay("spectacles", SHOWS_PERIOD_S)
            if res.downloaded:
                await self._save_events("spectacles", events, _utc(self.clock()))
            self._reset_failures("spectacles")
            await self._record_status("spectacles", started, True, None, continuous=True, at=res.fetched_at)
            return self._remaining_delay(res.fetched_at, SHOWS_PERIOD_S)
        except Exception as err:
            log.warning("Spectacles indisponibles : %r", err)
            await self._record_status("spectacles", started, False, short_error(err), continuous=True)
            return self._fail_delay("spectacles", SHOWS_PERIOD_S)

    # ---------- Tâches quotidiennes / hebdomadaires / 30 jours ----------

    async def _backup_fresh(self) -> bool:
        info = await db.load_document_info(self.pool, "sauvegarde")  # date notée par deploy/sauvegarde.sh
        return info is not None and self.clock() - info[2].timestamp() < db.BACKUP_MAX_AGE_S

    async def run_purge(self) -> float | None:
        """Crée les partitions du jour et purge les vieilles positions et job_runs."""
        started = self.clock()
        if await self.check_lock() != "held" or self.pool is None:
            await self._record_status("purge", started, False, "PostgreSQL indisponible", continuous=False)
            return None
        try:
            today = _utc(self.clock()).date()
            await db.ensure_partitions(self.pool, today)
            self._ensured_days.add(today)
            if self.backup_required and not await self._backup_fresh():
                error = "Aucune sauvegarde réussie depuis 26 h : rien n'est effacé"
                await self._record_status("purge", started, False, error, continuous=False)
                return PURGE_RETRY_S
            await db.purge(self.pool, today)
            await self._record_status("purge", started, True, None, continuous=False)
        except Exception as err:
            log.warning("Purge impossible : %r", err)
            await self._record_status("purge", started, False, short_error(err), continuous=False)
        return None

    async def run_punctuality(self) -> None:
        """Calcule les retards habituels des trams et des bus par type de jour à partir des passages terminés."""
        started = self.clock()
        if await self.check_lock() != "held" or self.pool is None:
            await self._record_status(
                "ponctualite", started, False, "PostgreSQL indisponible", continuous=False
            )
            return
        try:
            today_service = service_time(self.clock())[0]
            holidays = self.ridership.holidays
            excluded = await db.load_excluded_days(self.pool)
            all_days = await db.load_completed_trip_days(self.pool, today_service)

            await self._fill_planned(today_service)
            line_ids = await db.load_line_ids(self.pool)
            by_type: dict[str, list[date]] = {dt: [] for dt in punctuality.DAY_TYPES}
            for day in all_days:
                if day in excluded or punctuality.is_auto_excluded(day):
                    continue
                day_type = punctuality.punctuality_day_type(day, holidays, warn=True)
                if day_type is not None:
                    by_type[day_type].append(day)

            for day_type in punctuality.DAY_TYPES:
                if await self.check_lock() != "held":
                    raise RuntimeError("Verrou perdu")
                candidates = by_type[day_type]
                chosen = (
                    await db.filter_days_with_tram_passages(
                        self.pool, candidates, limit=punctuality.MAX_DAYS_PER_TYPE
                    )
                    if candidates
                    else []
                )
                rows = []
                # Une ligne à la fois : trente jours de toutes les lignes prendraient plus de 500 Mo.
                for line_id in line_ids if chosen else ():
                    passages = await db.load_line_passages(self.pool, chosen, line_id)
                    rows += await asyncio.to_thread(
                        punctuality.compute_day_type_delays, day_type, line_id, passages
                    )
                    del passages
                await db.replace_typical_delays(self.pool, day_type, rows)

            await self._record_status("ponctualite", started, True, None, continuous=False)
        except Exception as err:
            log.warning("Calcul ponctualité impossible : %r", err)
            await self._record_status(
                "ponctualite", started, False, short_error(err), continuous=False
            )

    async def _fill_planned(self, today: date) -> None:
        """Complète les heures prévues que la TaM n'envoie pas, d'après ses horaires publiés."""
        if self.gtfs_zip is None:
            return
        since = today - timedelta(days=FILL_DAYS)
        trips = await db.load_unplanned_trips(self.pool, since, today)
        if not trips:
            return
        # Une seule lecture des horaires, puis un jour à la fois. Les courses jamais suivies reviennent chaque nuit :
        # elles ne doivent pas faire croire que les jours plus anciens sont complets.
        times = await asyncio.to_thread(history.planned_times, self.gtfs_zip, {trip_id for _, trip_id in trips})
        for day in sorted({day for day, _ in trips}):
            missing = await db.load_unplanned_passages(self.pool, day)
            await db.fill_planned(self.pool, history.fill_planned(day, missing, times))

    async def run_habits(self) -> None:
        """Apprend l'allure habituelle des trams et des bus dans les positions des derniers jours."""
        started = self.clock()
        if self.pool is None or self.network is None or await self.check_lock() != "held":
            await self._record_status(
                "allures", started, False, "PostgreSQL ou réseau indisponible", continuous=False
            )
            return
        try:
            trips = self.network.trips.items()
            trams = {trip_id: (trip.line_id, trip.route) for trip_id, trip in trips if trip.route}
            buses = {trip_id: (trip.line_id, trip.road) for trip_id, trip in trips if trip.road}
            today = _utc(self.clock()).date()
            learned = []
            for name, routes in (("trams", trams), ("bus", buses)):
                for line_id in sorted({line_id for line_id, _ in routes.values()}):
                    # Un jour et une ligne à la fois, pour ne pas charger toutes les positions en mémoire.
                    for back in range(HABIT_DAYS + 1):  # aujourd'hui compris
                        positions = await db.load_line_positions(
                            self.pool, today - timedelta(days=back), line_id
                        )
                        learned.append(await asyncio.to_thread(habits.learn, positions, routes))
                        del positions
                # Au démarrage, les trams n'attendent pas les bus ; ensuite, tout change d'un coup.
                if name == "bus" or self.habits is None:
                    self.habits = await asyncio.to_thread(habits.Habits, learned)
                log.info(
                    "Allure apprise (%s) : %d exemples en tout, %.0f s",
                    name,
                    sum(len(rows) for day in learned for rows in day.values()),
                    self.clock() - started,
                )
            await self._record_status("allures", started, True, None, continuous=False)
        except Exception as err:
            # L'apprentissage précédent, ou à défaut les prévisions, continue de servir.
            log.warning("Apprentissage des allures impossible : %r", err)
            await self._record_status("allures", started, False, short_error(err), continuous=False)

    async def maybe_run_punctuality_at_startup(self) -> bool:
        """Lance le calcul de ponctualité au démarrage si la table est vide ou en retard."""
        if self.pool is None or await self.check_lock() != "held":
            return False
        today_service = service_time(self.clock())[0]
        try:
            is_empty, last_ok = await db.punctuality_status(self.pool)
        except DB_ERRORS as err:
            log.warning("Vérification ponctualité au démarrage impossible : %r", err)
            return False
        if (
            is_empty
            or last_ok is None
            or service_time(last_ok.timestamp())[0] < today_service
        ):
            await self.run_punctuality()
            return True
        return False

    async def run_tam_gtfs(self, *, force: bool = True) -> None:
        """Met à jour les horaires TaM et recalcule réseau, courses prévues et documents."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return
        try:
            await self._load_gtfs(force=force)
            if self.network is None:
                await self._use_gtfs_copy()
            today = service_time(self.clock())[0]
            await self.publish_network(today, force=True)
            await self._record_status("tam-gtfs", started, True, None, continuous=False)
        except Exception as err:
            log.warning("Mise à jour GTFS TaM impossible (%s), version conservée", short_error(err))
            await self._record_status("tam-gtfs", started, False, short_error(err), continuous=False)

    @follows_parameters
    async def run_sncf_gtfs(self, *, force: bool = True) -> float | None:
        """Met à jour les horaires SNCF du jour."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return None
        await self._flush_context_pending()
        today = service_time(self.clock())[0]
        try:
            async with self._sncf_lock:
                params = self.params
                trains, res = await jobs.load_sncf_schedule(
                    self._active_pool(),
                    self.client,
                    today,
                    max_age_s=0 if force else jobs.SNCF_MAX_AGE_S,
                    clock=self.clock,
                    cache=self._doc_cache,
                    params=params,
                )
            self.trains = {today: trains}
            if self._trains_delays_day != today:
                await asyncio.to_thread(self.context.set_trains, trains, today, params)
            self._queue_doc_if_needed("sncf.zip", res)
            if res.error is not None:
                await self._record_status(
                    "sncf-gtfs", started, False, short_error(res.error), continuous=False
                )
                return self._fail_delay("sncf-gtfs", jobs.SNCF_MAX_AGE_S)
            if res.downloaded and self._trains_delays_day != today:
                await self._save_trains(today, trains, _utc(self.clock()))
            self._reset_failures("sncf-gtfs")
            await self._record_status(
                "sncf-gtfs",
                started,
                True,
                None,
                continuous=not res.downloaded and not force,
                at=res.fetched_at,
            )
            return None
        except Exception as err:
            log.warning("Mise à jour GTFS SNCF impossible : %r", err)
            await self._record_status("sncf-gtfs", started, False, short_error(err), continuous=False)
            return self._fail_delay("sncf-gtfs", jobs.SNCF_MAX_AGE_S)

    @follows_parameters
    async def run_matches(self, *, force: bool = True) -> float | None:
        """Met à jour les matchs à domicile."""
        started = self.clock()
        if await self.check_lock() == "lost" or self.network is None:
            return None
        await self._flush_context_pending()
        try:
            try:
                venues, venues_res = await self._get_venues(force=False)
                if venues_res.error is not None:
                    retry = self._fail_delay("lieux", jobs.VENUES_MAX_AGE_S)
                    self._venues_retry_at = self.clock() + retry
                    await self._record_status(
                        "lieux", started, False, short_error(venues_res.error), continuous=False
                    )
                    if self._scheduler is not None:
                        self._scheduler.reschedule("lieux", retry)
            except Exception as err:
                log.warning("Lieux indisponibles pour les matchs : %r", err)
                venues = list(self._venues)

            events, res = await jobs.load_matches(
                self._active_pool(),
                self.client,
                venues,
                self._tram_stations(),
                max_age_s=0 if force else jobs.MATCHES_MAX_AGE_S,
                clock=self.clock,
                sleep=self.sleep,
                cache=self._doc_cache,
                params=self.params,
            )
            self.known_events["matchs"] = events
            self._merge_events()
            self._queue_doc_if_needed("matchs", res)
            if res.error is not None:
                await self._record_status(
                    "matchs", started, False, short_error(res.error), continuous=False
                )
                return self._fail_delay("matchs", jobs.MATCHES_MAX_AGE_S)
            if res.downloaded:
                await self._save_events("matchs", events, _utc(self.clock()))
            self._reset_failures("matchs")
            await self._record_status(
                "matchs",
                started,
                True,
                None,
                continuous=not res.downloaded and not force,
                at=res.fetched_at,
            )
            return None
        except Exception as err:
            log.warning("Matchs indisponibles : %r", err)
            await self._record_status("matchs", started, False, short_error(err), continuous=False)
            return self._fail_delay("matchs", jobs.MATCHES_MAX_AGE_S)

    @follows_parameters
    async def run_fairs(self, *, force: bool = True) -> float | None:
        """Met à jour les marchés et salons."""
        started = self.clock()
        if await self.check_lock() == "lost" or self.network is None:
            return None
        await self._flush_context_pending()
        try:
            today = service_time(self.clock())[0]
            events, res = await jobs.load_fairs(
                self._active_pool(),
                self.client,
                self._tram_stations(),
                today,
                max_age_s=0 if force else jobs.FAIRS_MAX_AGE_S,
                clock=self.clock,
                cache=self._doc_cache,
                params=self.params,
            )
            self.known_events["marches"] = events
            self._fairs_day = today
            self._merge_events()
            self._queue_doc_if_needed("marches", res)
            if res.error is not None:
                await self._record_status(
                    "marches", started, False, short_error(res.error), continuous=False
                )
                return self._fail_delay("marches", jobs.FAIRS_MAX_AGE_S)
            if res.downloaded:
                await self._save_events("marches", events, _utc(self.clock()))
            self._reset_failures("marches")
            await self._record_status(
                "marches",
                started,
                True,
                None,
                continuous=not res.downloaded and not force,
                at=res.fetched_at,
            )
            return None
        except Exception as err:
            log.warning("Marchés indisponibles : %r", err)
            await self._record_status("marches", started, False, short_error(err), continuous=False)
            return self._fail_delay("marches", jobs.FAIRS_MAX_AGE_S)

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

    async def run_venues(self, *, force: bool = True) -> float | None:
        """Met à jour les salles et stades (Wikidata + IGN, tous les 30 jours)."""
        started = self.clock()
        if await self.check_lock() == "lost":
            return None
        await self._flush_context_pending()
        try:
            _, res = await self._get_venues(force=force)
            if res.error is not None:
                retry = self._fail_delay("lieux", jobs.VENUES_MAX_AGE_S)
                self._venues_retry_at = self.clock() + retry
                await self._record_status(
                    "lieux", started, False, short_error(res.error), continuous=False
                )
                return retry
            self._reset_failures("lieux")
            await self._record_status(
                "lieux",
                started,
                True,
                None,
                continuous=not res.downloaded and not force,
                at=res.fetched_at,
            )
            return None
        except Exception as err:
            log.warning("Mise à jour lieux impossible : %r", err)
            retry = self._fail_delay("lieux", jobs.VENUES_MAX_AGE_S)
            self._venues_retry_at = self.clock() + retry
            await self._record_status("lieux", started, False, short_error(err), continuous=False)
            return retry

    # ---------- Boucles et arrêt propre ----------

    def build_scheduler(self) -> Scheduler:
        sched = Scheduler(clock=self.clock)
        sched.add_periodic("parametres", PARAMETERS_PERIOD_S, self.run_parameters)
        sched.add_daily("purge", 3, 30, self.run_purge)
        sched.add_daily("tam-gtfs", 4, 0, lambda: self.run_tam_gtfs(force=True))
        sched.add_daily("sncf-gtfs", 4, 15, lambda: self.run_sncf_gtfs(force=True))
        sched.add_daily("jour-service", 5, 0, self.run_service_day)
        sched.add_daily("matchs", 5, 0, lambda: self.run_matches(force=True))
        sched.add_daily("ponctualite", 5, 10, self.run_punctuality)
        sched.add_daily("allures", 5, 20, self.run_habits)
        sched.add_daily("marches", 6, 0, lambda: self.run_fairs(force=True))
        sched.add_weekly("traces", 0, 4, 30, lambda: self.run_tracks(force=True))
        venues_cached = self._doc_cache.get("lieux")
        first_venues = (
            max(self.clock() + 1.0, venues_cached[1] + VENUES_PERIOD_S)
            if venues_cached is not None
            else None
        )
        sched.add_periodic(
            "lieux", VENUES_PERIOD_S, lambda: self.run_venues(force=True), first_run=first_venues
        )
        for task in sched.tasks:
            task.run = functools.partial(self._run_job, task.name, task.run)
        return sched

    async def _run_job(self, name: str, run):
        """Lance une tâche, sauf si elle est en pause sans avoir été demandée, et jamais deux fois en même temps."""
        if name in self._paused and name not in self._ordered:
            return None
        async with self._job_locks[name]:
            self._ordered.discard(name)
            self._active.add(name)
            try:
                return await run()
            finally:
                self._active.discard(name)

    async def _sync_orders(self) -> None:
        """Relit les pauses et les lancements demandés, et réveille les tâches concernées."""
        pool = self._active_pool()
        if pool is None:
            return
        try:
            if not self._catalog_saved:
                await db.save_catalog(pool, catalog.JOBS)
                self._catalog_saved = True
            paused, requested = await db.sync_orders(pool, self._active | self._ordered)
        except DB_ERRORS as err:
            log.debug("Ordres non relus : %r", err)
            return
        if paused != self._paused:
            log.info("Tâches en pause : %s", ", ".join(sorted(paused)) or "aucune")
        resumed, self._paused = self._paused - paused, paused
        for name in requested:
            log.info("%s : lancement demandé", name)
            self._ordered.add(name)
            self._scheduler.reschedule(name, 0)
        scheduled = {task.name for task in self._scheduler.tasks}
        for name in resumed | requested:
            self._wakes["planificateur" if name in scheduled else name].set()

    async def _orders_loop(self) -> None:
        while not self._shutdown.is_set() and not self._lock_lost.is_set():
            await self._wait(ORDERS_PERIOD_S)
            await self._sync_orders()

    async def _heartbeat_loop(self) -> None:
        while not self._shutdown.is_set():
            await self.write_heartbeat()
            await self._wait(HEARTBEAT_PERIOD_S, break_on_lock_lost=False)

    async def _loop_dynamic(self, name: str, step, forced=None) -> None:
        """Répète `step` ; `forced` le remplace quand la tâche est demandée, pour ignorer une copie encore fraîche."""
        wake = self._wakes[name]
        while not self._shutdown.is_set() and not self._lock_lost.is_set():
            wake.clear()
            try:
                if name in self._ordered:
                    delay = await self._run_job(name, forced or step)
                elif name in self._paused:
                    delay = PAUSED_WAIT_S
                else:
                    delay = await step()
            except Exception:
                log.exception("Erreur non gérée dans %s", name)
                delay = LIVE_PERIOD_S
            await self._wait(delay, wake=wake)

    async def _scheduler_loop(self, sched: Scheduler) -> None:
        while not self._shutdown.is_set() and not self._lock_lost.is_set():
            self._wakes["planificateur"].clear()
            await sched.run_due()
            await self._save_next_runs(sched)
            deadline = sched.next_deadline()
            wait_s = 60.0 if deadline is None else max(1.0, min(60.0, deadline - self.clock()))
            await self._wait(wait_s, wake=self._wakes["planificateur"])

    async def _startup_context(self) -> None:
        """Complète le contexte au démarrage depuis `documents` ou les sources expirées."""
        async def run_one(name: str, run):
            retry = await self._run_job(name, run)
            if retry is not None and self._scheduler is not None:
                self._scheduler.reschedule(name, retry)

        await asyncio.gather(
            run_one("lieux", lambda: self.run_venues(force=False)),
            run_one("sncf-gtfs", lambda: self.run_sncf_gtfs(force=False)),
            run_one("matchs", lambda: self.run_matches(force=False)),
            run_one("marches", lambda: self.run_fairs(force=False)),
            self._run_job("ponctualite", self.maybe_run_punctuality_at_startup),
            self._run_job("allures", self.run_habits),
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

                self._scheduler = self.build_scheduler()
                self._ordered.clear()
                await self._sync_orders()  # avant de lancer la première tâche
                tasks = [
                    asyncio.create_task(self._loop_dynamic("tam-live", self.tick_live), name="tam-live"),
                    asyncio.create_task(self._loop_dynamic("tam-alertes", self.tick_alerts), name="tam-alertes"),
                    asyncio.create_task(self._loop_dynamic("sncf-retards", self.tick_sncf_delays), name="sncf-retards"),
                    asyncio.create_task(self._loop_dynamic("meteo", self.tick_weather, lambda: self.tick_weather(force=True)), name="meteo"),
                    asyncio.create_task(self._loop_dynamic("spectacles", self.tick_shows, lambda: self.tick_shows(force=True)), name="spectacles"),
                    asyncio.create_task(self._startup_context(), name="startup-context"),
                    asyncio.create_task(self._scheduler_loop(self._scheduler), name="scheduler"),
                    asyncio.create_task(self._orders_loop(), name="ordres"),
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
    async with httpx.AsyncClient(
        timeout=15,
        follow_redirects=True,
        max_redirects=5,
        headers=jobs.AGENT,
        event_hooks={"request": [https_only]},
    ) as client:
        collector = Collector(pool, redis, client, backup_required=os.environ.get("SAUVEGARDE_REQUISE") == "1")
        log.info("Collecteur démarré, en attente du verrou")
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
            log.info("Collecteur arrêté")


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
