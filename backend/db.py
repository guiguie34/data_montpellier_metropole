"""Accès PostgreSQL : migrations, partitions, historique et verrou du collecteur."""

import asyncio
import json
import os
import re
import sys
from contextlib import asynccontextmanager
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

import asyncpg

MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "migrations"
MIGRATE_LOCK = 7_419_101
COLLECTOR_LOCK = 7_419_102
API_ROLE = "transports_api"
MONITOR_ROLE = "transports_veille"
MIN_PASSWORD = 16
BACKUP_MAX_AGE_S = 26 * 3600
POSITION_PARTITION_RE = re.compile(r"positions_(\d{4})_(\d{2})_(\d{2})")
DB_ERRORS = (
    asyncpg.PostgresError,
    asyncpg.InterfaceError,
    asyncpg.InternalClientError,
    OSError,
    asyncio.TimeoutError,
)

# Valeurs que PostgreSQL refusera toujours : les renvoyer ne sert à rien, contrairement à une panne.
DATA_ERRORS = (asyncpg.DataError, asyncpg.ProgramLimitExceededError, ValueError, OverflowError)


async def connect(url: str, **kwargs) -> asyncpg.Pool:
    """Ouvre un pool de connexions PostgreSQL."""
    kwargs.setdefault("min_size", 1)
    kwargs.setdefault("max_size", 10)
    return await asyncpg.create_pool(url, **kwargs)


async def close_pool(pool: asyncpg.Pool, timeout: float = 3.0) -> None:
    """Ferme un pool PostgreSQL dans un délai borné, puis termine les connexions restantes."""
    try:
        await asyncio.wait_for(pool.close(), timeout=timeout)
    except DB_ERRORS:
        pool.terminate()


async def migrate(pool: asyncpg.Pool, migrations_dir: Path = MIGRATIONS_DIR) -> list[str]:
    """Applique les migrations SQL manquantes dans l'ordre, sous verrou consultatif."""
    applied_now: list[str] = []
    async with pool.acquire() as conn:
        await conn.execute("SELECT pg_advisory_lock($1)", MIGRATE_LOCK)
        try:
            await conn.execute(
                """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                    name text PRIMARY KEY,
                    applied_at timestamptz NOT NULL DEFAULT now()
                )
                """
            )
            done = {
                row["name"]
                for row in await conn.fetch("SELECT name FROM schema_migrations")
            }
            for path in sorted(migrations_dir.glob("*.sql")):
                if path.name in done:
                    continue
                sql = path.read_text(encoding="utf-8")
                async with conn.transaction():
                    await conn.execute(sql)
                    await conn.execute(
                        "INSERT INTO schema_migrations (name) VALUES ($1)",
                        path.name,
                    )
                applied_now.append(path.name)
        finally:
            await conn.execute("SELECT pg_advisory_unlock($1)", MIGRATE_LOCK)
    return applied_now


async def _ensure_role(conn: asyncpg.Connection, role: str, password: str, limit: int) -> None:
    """Crée ou met à jour un compte sans privilège, aux requêtes courtes et en lecture seule."""
    if not await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = $1", role):
        await conn.execute(f"CREATE ROLE {role}")
    # ALTER ROLE n'accepte pas de paramètre : PostgreSQL échappe lui-même le mot de passe.
    await conn.execute(
        await conn.fetchval(
            f"SELECT format('ALTER ROLE {role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE "
            f"NOREPLICATION NOBYPASSRLS CONNECTION LIMIT {limit} PASSWORD %L', $1::text)",
            password,
        )
    )
    await conn.execute(
        f"""
        ALTER ROLE {role} SET default_transaction_read_only = on;
        ALTER ROLE {role} SET statement_timeout = '5s';
        REVOKE ALL ON ALL TABLES IN SCHEMA public FROM {role};
        """
    )


async def ensure_api_role(pool: asyncpg.Pool, password: str) -> None:
    """Compte de l'API, seule partie exposée aux visiteurs : lecture seule sur `documents` et `typical_delays`."""
    if len(password) < MIN_PASSWORD:
        raise ValueError(f"API_PASSWORD doit compter au moins {MIN_PASSWORD} caractères")
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute("SELECT pg_advisory_xact_lock($1)", MIGRATE_LOCK)
        await _ensure_role(conn, API_ROLE, password, 20)
        await conn.execute(
            f"GRANT USAGE ON SCHEMA public TO {API_ROLE}; "
            f"GRANT SELECT ON documents, typical_delays TO {API_ROLE}"
        )


async def ensure_monitor_role(pool: asyncpg.Pool, password: str) -> None:
    """Compte des tableaux de bord : statistiques de PostgreSQL et lecture seule sur `position_errors`."""
    if len(password) < MIN_PASSWORD:
        raise ValueError(f"VEILLE_PASSWORD doit compter au moins {MIN_PASSWORD} caractères")
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute("SELECT pg_advisory_xact_lock($1)", MIGRATE_LOCK)
        await _ensure_role(conn, MONITOR_ROLE, password, 8)
        await conn.execute(
            f"GRANT pg_monitor TO {MONITOR_ROLE}; "
            f"GRANT USAGE ON SCHEMA public TO {MONITOR_ROLE}; "
            f"GRANT SELECT ON position_errors, job_runs, job_health TO {MONITOR_ROLE}"
        )


def _to_date(value: date) -> date:
    return date(value.year, value.month, value.day)


def _to_dt(value) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return datetime.fromtimestamp(value, timezone.utc)
    return value


def _next_month(year: int, month: int) -> date:
    return date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)


async def ensure_partitions(pool: asyncpg.Pool, day: date) -> None:
    """Crée les partitions utiles autour de `day` (positions par jour UTC, passages par mois)."""
    base = _to_date(day)
    days = [base - timedelta(days=1), base, base + timedelta(days=1)]
    months = sorted({(d.year, d.month) for d in days})

    async with pool.acquire() as conn:
        for d in days:
            next_day = d + timedelta(days=1)
            table = f"positions_{d:%Y_%m_%d}"
            await conn.execute(
                f"CREATE TABLE IF NOT EXISTS {table} "
                f"PARTITION OF positions "
                f"FOR VALUES FROM ('{d.isoformat()} 00:00:00+00') "
                f"TO ('{next_day.isoformat()} 00:00:00+00')"
            )
        for year, month in months:
            start = date(year, month, 1)
            end = _next_month(year, month)
            table = f"passages_{year:04d}_{month:02d}"
            await conn.execute(
                f"CREATE TABLE IF NOT EXISTS {table} "
                f"PARTITION OF passages "
                f"FOR VALUES FROM ('{start.isoformat()}') "
                f"TO ('{end.isoformat()}')"
            )


async def purge(
    pool: asyncpg.Pool,
    today: date,
    positions_days: int = 30,
    runs_days: int = 30,
    trains_days: int = 90,
) -> None:
    """Supprime les vieilles partitions de positions (DROP), anciens job_runs et vieux trains."""
    base = _to_date(today)
    pos_cutoff = base - timedelta(days=positions_days)
    runs_cutoff = datetime.combine(
        base - timedelta(days=runs_days), time.min, tzinfo=timezone.utc
    )
    trains_cutoff = base - timedelta(days=trains_days)

    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT c.relname
            FROM pg_inherits i
            JOIN pg_class c ON c.oid = i.inhrelid
            JOIN pg_class p ON p.oid = i.inhparent
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE p.relname = 'positions'
              AND n.nspname = current_schema()
            """
        )
        for row in rows:
            name = row["relname"]
            match = POSITION_PARTITION_RE.fullmatch(name)
            if not match:
                continue
            part_day = date(int(match[1]), int(match[2]), int(match[3]))
            if part_day < pos_cutoff:
                await conn.execute(f'DROP TABLE IF EXISTS "{name}"')
        await conn.execute("DELETE FROM job_runs WHERE started_at < $1", runs_cutoff)
        await conn.execute("DELETE FROM trains WHERE service_day < $1", trains_cutoff)


async def save_network(pool: asyncpg.Pool, lines, stops) -> None:
    """Enregistre ou met à jour lignes et arrêts sans supprimer ceux disparus."""
    lines = list(lines)
    stops = list(stops)
    if not lines and not stops:
        return
    async with pool.acquire() as conn, conn.transaction():
        if lines:
            await conn.executemany(
                """
                INSERT INTO lines (id, name, long_name, mode, color, text_color)
                VALUES ($1, $2, $3, $4, $5, $6)
                ON CONFLICT (id) DO UPDATE SET
                    name = EXCLUDED.name,
                    long_name = EXCLUDED.long_name,
                    mode = EXCLUDED.mode,
                    color = EXCLUDED.color,
                    text_color = EXCLUDED.text_color
                """,
                lines,
            )
        if stops:
            await conn.executemany(
                """
                INSERT INTO stops (id, name, station_id, lat, lon)
                VALUES ($1, $2, $3, $4, $5)
                ON CONFLICT (id) DO UPDATE SET
                    name = EXCLUDED.name,
                    station_id = EXCLUDED.station_id,
                    lat = EXCLUDED.lat,
                    lon = EXCLUDED.lon
                """,
                stops,
            )


async def save_trips(pool: asyncpg.Pool, rows) -> None:
    """Enregistre les courses en conservant vehicle_id connu et le plus ancien first_seen."""
    rows = list(rows)
    if not rows:
        return
    async with pool.acquire() as conn, conn.transaction():
        await conn.executemany(
            """
            INSERT INTO trips (
                service_day, trip_id, line_id, headsign, vehicle_id, first_seen, canceled
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            ON CONFLICT (service_day, trip_id) DO UPDATE SET
                line_id = EXCLUDED.line_id,
                headsign = COALESCE(EXCLUDED.headsign, trips.headsign),
                vehicle_id = COALESCE(EXCLUDED.vehicle_id, trips.vehicle_id),
                first_seen = LEAST(trips.first_seen, EXCLUDED.first_seen),
                canceled = EXCLUDED.canceled
            """,
            rows,
        )


async def save_planned_trips(pool: asyncpg.Pool, rows) -> None:
    """Ajoute les courses prévues, sans jamais modifier ce que le direct a déjà appris."""
    rows = list(rows)
    if not rows:
        return
    async with pool.acquire() as conn, conn.transaction():
        await conn.executemany(
            """
            INSERT INTO trips (
                service_day, trip_id, line_id, headsign, vehicle_id, first_seen, canceled
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            ON CONFLICT (service_day, trip_id) DO NOTHING
            """,
            rows,
        )


async def save_passages(pool: asyncpg.Pool, rows) -> None:
    """Enregistre les passages prévus et estimés (dernière valeur retenue)."""
    rows = list(rows)
    if not rows:
        return
    async with pool.acquire() as conn, conn.transaction():
        await conn.executemany(
            """
            INSERT INTO passages (
                service_day, trip_id, stop_id, planned_at, estimated_at, skipped
            )
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (service_day, trip_id, stop_id) DO UPDATE SET
                planned_at = EXCLUDED.planned_at,
                estimated_at = EXCLUDED.estimated_at,
                skipped = EXCLUDED.skipped
            """,
            rows,
        )


async def save_positions(pool: asyncpg.Pool, rows) -> None:
    """Ajoute un lot de positions en ignorant les doublons."""
    rows = list(rows)
    if not rows:
        return
    async with pool.acquire() as conn, conn.transaction():
        await conn.executemany(
            """
            INSERT INTO positions (
                seen_at, vehicle_id, trip_id, line_id, lat, lon, bearing, speed
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            ON CONFLICT (vehicle_id, seen_at) DO NOTHING
            """,
            rows,
        )


async def save_position_errors(pool: asyncpg.Pool, rows) -> None:
    """Cumule les écarts journaliers de position par ligne et mode (appris ou estimé)."""
    rows = list(rows)
    if not rows:
        return
    async with pool.acquire() as conn, conn.transaction():
        await conn.executemany(
            """
            INSERT INTO position_errors (
                service_day, line_id, learned, points, sum_abs_m, sum_m, within_50, over_200
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            ON CONFLICT (service_day, line_id, learned) DO UPDATE SET
                points = position_errors.points + EXCLUDED.points,
                sum_abs_m = position_errors.sum_abs_m + EXCLUDED.sum_abs_m,
                sum_m = position_errors.sum_m + EXCLUDED.sum_m,
                within_50 = position_errors.within_50 + EXCLUDED.within_50,
                over_200 = position_errors.over_200 + EXCLUDED.over_200
            """,
            rows,
        )


async def save_alerts(pool: asyncpg.Pool, rows, now: datetime) -> None:
    """Enregistre les alertes en conservant first_seen et en mettant à jour last_seen."""
    rows = list(rows)
    if not rows:
        return
    params = [
        (alert_id, body, list(line_ids), starts_at, ends_at, now)
        for alert_id, body, line_ids, starts_at, ends_at in rows
    ]
    async with pool.acquire() as conn, conn.transaction():
        await conn.executemany(
            """
            INSERT INTO alerts (
                id, body, line_ids, starts_at, ends_at, first_seen, last_seen
            )
            VALUES ($1, $2, $3, $4, $5, $6, $6)
            ON CONFLICT (id) DO UPDATE SET
                body = EXCLUDED.body,
                line_ids = EXCLUDED.line_ids,
                starts_at = EXCLUDED.starts_at,
                ends_at = EXCLUDED.ends_at,
                last_seen = EXCLUDED.last_seen
            """,
            params,
        )


async def save_weather(pool: asyncpg.Pool, rows) -> None:
    """Enregistre la météo horaire (upsert par heure, sans purge)."""
    dedup = {}
    for hour, temperature, precipitation, gusts in rows:
        dt = _to_dt(hour)
        dedup[dt] = (dt, temperature, precipitation, gusts)
    if not dedup:
        return
    async with pool.acquire() as conn, conn.transaction():
        await conn.executemany(
            """
            INSERT INTO weather (hour, temperature, precipitation, gusts)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (hour) DO UPDATE SET
                temperature = EXCLUDED.temperature,
                precipitation = EXCLUDED.precipitation,
                gusts = EXCLUDED.gusts
            """,
            list(dedup.values()),
        )


async def save_trains(
    pool: asyncpg.Pool,
    day: date,
    trains,
    now: datetime | None = None,
) -> None:
    """Enregistre les trains du jour (horaires réels) et marque annulés ceux à venir absents."""
    base = _to_date(day)
    now_dt = datetime.now(timezone.utc) if now is None else _to_dt(now)
    dedup = {}
    for item in trains:
        if isinstance(item, tuple):
            trip_id, station, arrival, departure, weight = item
        else:
            trip_id, station = item.trip_id, item.station
            arrival, departure, weight = item.arrival, item.departure, item.weight
        dedup[(trip_id, station)] = (
            base,
            trip_id,
            station,
            _to_dt(arrival),
            _to_dt(departure),
            float(weight),
        )
    rows = list(dedup.values())
    trip_ids = [r[1] for r in rows]
    stations = [r[2] for r in rows]
    async with pool.acquire() as conn, conn.transaction():
        if rows:
            await conn.executemany(
                """
                INSERT INTO trains (
                    service_day, trip_id, station, arrival, departure, weight, canceled
                )
                VALUES ($1, $2, $3, $4, $5, $6, false)
                ON CONFLICT (service_day, trip_id, station) DO UPDATE SET
                    arrival = EXCLUDED.arrival,
                    departure = EXCLUDED.departure,
                    weight = EXCLUDED.weight,
                    canceled = false
                """,
                rows,
            )
        await conn.execute(
            """
            UPDATE trains
            SET canceled = true
            WHERE service_day = $1
              AND GREATEST(arrival, departure) > $2
              AND NOT canceled
              AND (trip_id, station) NOT IN (
                  SELECT * FROM unnest($3::text[], $4::text[])
              )
            """,
            base,
            now_dt,
            trip_ids,
            stations,
        )


async def save_venues(pool: asyncpg.Pool, venues) -> None:
    """Enregistre les salles et stades (upsert par nom, sans suppression)."""
    dedup = {}
    for item in venues:
        if isinstance(item, tuple):
            name, lat, lon, capacity, aliases = item
        else:
            name, lat, lon = item.name, item.lat, item.lon
            capacity, aliases = item.capacity, item.aliases
        alias_list = list(dict.fromkeys(aliases or ()))
        prev = dedup.get(name)
        if prev is not None:
            merged_aliases = list(dict.fromkeys([*prev[4], *alias_list]))
            if capacity is not None and (prev[3] is None or capacity > prev[3]):
                dedup[name] = (name, float(lat), float(lon), float(capacity), merged_aliases)
            else:
                dedup[name] = (prev[0], prev[1], prev[2], prev[3], merged_aliases)
        else:
            cap = None if capacity is None else float(capacity)
            dedup[name] = (name, float(lat), float(lon), cap, alias_list)
    if not dedup:
        return
    async with pool.acquire() as conn, conn.transaction():
        await conn.executemany(
            """
            INSERT INTO venues (name, lat, lon, capacity, aliases)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (name) DO UPDATE SET
                lat = EXCLUDED.lat,
                lon = EXCLUDED.lon,
                capacity = EXCLUDED.capacity,
                aliases = EXCLUDED.aliases
            """,
            list(dedup.values()),
        )


async def save_events(
    pool: asyncpg.Pool,
    source: str,
    events,
    now: datetime,
) -> None:
    """Enregistre les événements d'une source et retire ses seuls futurs disparus."""
    now_dt = _to_dt(now)
    dedup = {}
    for item in events:
        if isinstance(item, tuple):
            title, venue, starts_at, ends_at, stops, crowd, lasting = item
        else:
            title, venue = item.title, item.venue
            starts_at, ends_at = item.start, item.end
            stops, crowd, lasting = item.stops, item.crowd, item.lasting
        start_dt = _to_dt(starts_at)
        end_dt = _to_dt(ends_at)
        stops_list = sorted(set(stops))
        key = (title, venue, start_dt)
        prev = dedup.get(key)
        if prev is not None:
            dedup[key] = (
                source,
                title,
                venue,
                start_dt,
                max(prev[4], end_dt),
                sorted(set(prev[5]) | set(stops_list)),
                max(prev[6], float(crowd)),
                bool(prev[7] or lasting),
            )
        else:
            dedup[key] = (
                source,
                title,
                venue,
                start_dt,
                end_dt,
                stops_list,
                float(crowd),
                bool(lasting),
            )
    rows = list(dedup.values())
    titles = [r[1] for r in rows]
    venues = [r[2] for r in rows]
    starts = [r[3] for r in rows]
    async with pool.acquire() as conn, conn.transaction():
        if rows:
            await conn.executemany(
                """
                INSERT INTO events (
                    source, title, venue, starts_at, ends_at, stops, crowd, lasting
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                ON CONFLICT (source, title, venue, starts_at) DO UPDATE SET
                    ends_at = EXCLUDED.ends_at,
                    stops = EXCLUDED.stops,
                    crowd = EXCLUDED.crowd,
                    lasting = EXCLUDED.lasting
                """,
                rows,
            )
        await conn.execute(
            """
            DELETE FROM events
            WHERE source = $1
              AND starts_at > $2
              AND (title, venue, starts_at) NOT IN (
                  SELECT * FROM unnest($3::text[], $4::text[], $5::timestamptz[])
              )
            """,
            source,
            now_dt,
            titles,
            venues,
            starts,
        )


async def save_document(
    pool: asyncpg.Pool,
    name: str,
    body: bytes,
    last_modified: str | None,
    now: datetime,
) -> None:
    """Stocke un document brut (GTFS, tracés…) avec sa date de récupération."""
    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO documents (name, body, last_modified, fetched_at)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (name) DO UPDATE SET
                body = EXCLUDED.body,
                last_modified = EXCLUDED.last_modified,
                fetched_at = EXCLUDED.fetched_at
            """,
            name,
            body,
            last_modified,
            now,
        )


async def load_document(
    pool: asyncpg.Pool, name: str
) -> tuple[bytes, str | None] | None:
    """Lit un document stocké ; renvoie None s'il est absent."""
    row = await load_document_info(pool, name)
    return None if row is None else (row[0], row[1])


async def load_document_info(
    pool: asyncpg.Pool, name: str
) -> tuple[bytes, str | None, datetime] | None:
    """Lit un document avec sa date de récupération ; renvoie None s'il est absent."""
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT body, last_modified, fetched_at FROM documents WHERE name = $1",
            name,
        )
    if row is None:
        return None
    return bytes(row["body"]), row["last_modified"], row["fetched_at"]


async def load_line_ids(pool: asyncpg.Pool) -> set[str]:
    """Renvoie les identifiants de lignes déjà présents en base."""
    async with pool.acquire() as conn:
        rows = await conn.fetch("SELECT id FROM lines")
    return {row["id"] for row in rows}


async def load_excluded_days(pool: asyncpg.Pool, *, timeout: float = 30.0) -> set[date]:
    """Renvoie les jours explicitement exclus du calcul de ponctualité."""
    async with pool.acquire() as conn:
        rows = await conn.fetch("SELECT day FROM excluded_days", timeout=timeout)
    return {row["day"] for row in rows}


async def load_completed_trip_days(
    pool: asyncpg.Pool, before_day: date, *, timeout: float = 30.0
) -> list[date]:
    """Jours de service terminés présents dans `trips`, du plus récent au plus ancien."""
    base = _to_date(before_day)
    async with pool.acquire() as conn:
        # Parcours d'index lâche sur (service_day, trip_id) : évite de balayer toute la table.
        rows = await conn.fetch(
            """
            WITH RECURSIVE days AS (
                (SELECT service_day FROM trips WHERE service_day < $1 ORDER BY service_day DESC LIMIT 1)
                UNION ALL
                SELECT (
                    SELECT t.service_day
                    FROM trips t
                    WHERE t.service_day < d.service_day
                    ORDER BY t.service_day DESC
                    LIMIT 1
                )
                FROM days d
                WHERE d.service_day IS NOT NULL
            )
            SELECT service_day FROM days WHERE service_day IS NOT NULL
            """,
            base,
            timeout=timeout,
        )
    return [row["service_day"] for row in rows]


async def load_tram_line_ids(pool: asyncpg.Pool, *, timeout: float = 30.0) -> list[str]:
    async with pool.acquire() as conn:
        rows = await conn.fetch("SELECT id FROM lines WHERE mode = 'tram' ORDER BY id", timeout=timeout)
    return [row["id"] for row in rows]


async def load_line_ids(pool: asyncpg.Pool, *, timeout: float = 30.0) -> list[str]:
    async with pool.acquire() as conn:
        rows = await conn.fetch("SELECT id FROM lines ORDER BY id", timeout=timeout)
    return [row["id"] for row in rows]


async def load_unplanned_trips(
    pool: asyncpg.Pool, since: date, until: date, *, timeout: float = 60.0
) -> list[tuple[date, str]]:
    """Courses ayant des passages sans heure prévue, de `since` inclus à `until` exclu."""
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT DISTINCT service_day, trip_id FROM passages
            WHERE service_day >= $1 AND service_day < $2
              AND planned_at IS NULL AND NOT skipped AND estimated_at IS NOT NULL
            """,
            since,
            until,
            timeout=timeout,
        )
    return [tuple(row) for row in rows]


async def load_unplanned_passages(
    pool: asyncpg.Pool, day: date, *, timeout: float = 60.0
) -> list[tuple[str, str, datetime]]:
    """Passages sans heure prévue : la TaM ne donne pas le retard des bus de banlieue."""
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT trip_id, stop_id, estimated_at FROM passages
            WHERE service_day = $1 AND planned_at IS NULL AND NOT skipped AND estimated_at IS NOT NULL
            """,
            day,
            timeout=timeout,
        )
    return [tuple(row) for row in rows]


async def fill_planned(pool: asyncpg.Pool, rows: list[tuple], *, timeout: float = 60.0) -> None:
    """Complète les heures prévues manquantes : (jour, course, arrêt, heure prévue)."""
    if not rows:
        return
    days, trips, stops, planned = zip(*rows)
    async with pool.acquire() as conn:
        await conn.execute(
            """
            UPDATE passages p SET planned_at = v.planned_at
            FROM unnest($1::date[], $2::text[], $3::text[], $4::timestamptz[])
              AS v(service_day, trip_id, stop_id, planned_at)
            WHERE p.service_day = v.service_day AND p.trip_id = v.trip_id AND p.stop_id = v.stop_id
              AND p.planned_at IS NULL AND p.service_day BETWEEN $5 AND $6
            """,
            days,
            trips,
            stops,
            planned,
            min(days),
            max(days),
            timeout=timeout,
        )


async def load_line_positions(
    pool: asyncpg.Pool, day: date, line_id: str, *, timeout: float = 60.0
) -> list[tuple]:
    """Positions d'une ligne pendant un jour UTC, course par course et dans l'ordre."""
    start = datetime(day.year, day.month, day.day, tzinfo=timezone.utc)
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT trip_id, vehicle_id, extract(epoch FROM seen_at)::float8, lat, lon, speed
            FROM positions
            WHERE seen_at >= $1 AND seen_at < $2 AND line_id = $3 AND trip_id IS NOT NULL
            ORDER BY trip_id, vehicle_id, seen_at
            """,
            start,
            start + timedelta(days=1),
            line_id,
            timeout=timeout,
        )
    return [tuple(row) for row in rows]


async def filter_days_with_tram_passages(
    pool: asyncpg.Pool,
    candidate_days: list[date],
    limit: int = 30,
    *,
    timeout: float = 60.0,
) -> list[date]:
    """Retient jusqu'à `limit` jours (les plus récents) ayant au moins un passage tram exploitable."""
    if not candidate_days or limit <= 0:
        return []
    found: list[date] = []
    batch_size = max(limit + 10, 40)
    async with pool.acquire() as conn:
        for i in range(0, len(candidate_days), batch_size):
            batch = candidate_days[i : i + batch_size]
            remaining = limit - len(found)
            rows = await conn.fetch(
                """
                SELECT d
                FROM unnest($1::date[]) AS d
                WHERE EXISTS (
                    SELECT 1
                    FROM passages p
                    JOIN trips t
                      ON t.service_day = p.service_day
                     AND t.trip_id = p.trip_id
                    JOIN lines l
                      ON l.id = t.line_id
                    WHERE p.service_day = d
                      AND l.mode = 'tram'
                      AND NOT t.canceled
                      AND NOT p.skipped
                      AND p.planned_at IS NOT NULL
                      AND p.estimated_at IS NOT NULL
                )
                ORDER BY d DESC
                LIMIT $2
                """,
                batch,
                remaining,
                timeout=timeout,
            )
            found.extend(row["d"] for row in rows)
            if len(found) >= limit:
                break
    return found[:limit]


async def load_line_passages(
    pool: asyncpg.Pool, days: list[date], line_id: str, *, timeout: float = 60.0
) -> list[tuple]:
    """Passages d'une ligne pour ces jours, course par course et dans l'ordre, hors courses annulées."""
    if not days:
        return []
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT p.service_day, p.trip_id, s.station_id, p.planned_at, p.estimated_at, p.skipped
            FROM passages p
            JOIN trips t ON t.service_day = p.service_day AND t.trip_id = p.trip_id
            JOIN stops s ON s.id = p.stop_id
            WHERE p.service_day = ANY($1::date[])
              AND p.service_day BETWEEN $2 AND $3
              AND t.line_id = $4
              AND NOT t.canceled
              AND COALESCE(p.planned_at, p.estimated_at) IS NOT NULL
            ORDER BY p.service_day, p.trip_id, COALESCE(p.planned_at, p.estimated_at), p.stop_id
            """,
            days,
            min(days),
            max(days),
            line_id,
            timeout=timeout,
        )
    return [tuple(row) for row in rows]


async def replace_typical_delays(
    pool: asyncpg.Pool,
    day_type: str,
    rows: list[tuple],
    *,
    timeout: float = 60.0,
) -> None:
    """Remplace les retards habituels d'un type de jour dans une seule transaction."""
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute(
            "DELETE FROM typical_delays WHERE day_type = $1",
            day_type,
            timeout=timeout,
        )
        if rows:
            await conn.copy_records_to_table(
                "typical_delays",
                records=rows,
                columns=(
                    "station",
                    "line_id",
                    "next_station",
                    "terminus",
                    "day_type",
                    "planned_minute",
                    "delays",
                    "observed_on",
                    "typical",
                    "early",
                    "late",
                    "days",
                ),
                timeout=timeout,
            )


async def load_typical_delays(pool: asyncpg.Pool, station_id: str) -> list:
    """Lit les retards habituels d'un arrêt regroupé (tous types de jour)."""
    async with pool.acquire() as conn:
        return await conn.fetch(
            """
            SELECT
                line_id,
                next_station,
                terminus,
                day_type,
                planned_minute,
                delays,
                observed_on,
                typical,
                early,
                late,
                days
            FROM typical_delays
            WHERE station = $1
            ORDER BY day_type, line_id, next_station, planned_minute
            """,
            station_id,
        )


async def punctuality_status(pool: asyncpg.Pool) -> tuple[bool, datetime | None]:
    """Renvoie (table_vide, dernier_succes_ponctualite) pour décider du calcul au démarrage."""
    async with pool.acquire() as conn:
        is_empty = await conn.fetchval(
            "SELECT NOT EXISTS (SELECT 1 FROM typical_delays)"
        )
        last_ok = await conn.fetchval(
            "SELECT MAX(finished_at) FROM job_runs WHERE job = 'ponctualite' AND ok IS TRUE"
        )
    return bool(is_empty), last_ok


async def load_parameters(pool: asyncpg.Pool, now: datetime) -> dict:
    """Lit les cinq tables de paramétrage dans une transaction répétable en lecture seule."""
    now_dt = _to_dt(now)
    async with pool.acquire() as conn:
        async with conn.transaction(isolation="repeatable_read", readonly=True):
            vehicles = await conn.fetch(
                """
                SELECT v.id, v.livery, m.maker, m.name, m.energy, m.length, m.years
                FROM vehicles v
                JOIN vehicle_models m ON m.id = v.model_id
                ORDER BY v.id
                """
            )
            rail_stations = await conn.fetch(
                """
                SELECT id, stop_key, boarding_share, alighting_share
                FROM rail_stations
                ORDER BY id, stop_key
                """
            )
            clubs = await conn.fetch("SELECT name FROM clubs ORDER BY name")
            settings = await conn.fetch(
                """
                SELECT DISTINCT ON (key) key, valid_from, value
                FROM settings
                WHERE valid_from <= $1
                ORDER BY key, valid_from DESC
                """,
                now_dt,
            )
    return {
        "vehicles": [dict(row) for row in vehicles],
        "rail_stations": [dict(row) for row in rail_stations],
        "clubs": [row["name"] for row in clubs],
        "settings": [
            {
                "key": row["key"],
                "valid_from": row["valid_from"],
                "value": json.loads(row["value"]) if isinstance(row["value"], str) else row["value"],
            }
            for row in settings
        ],
    }


async def record_run(
    pool: asyncpg.Pool,
    job: str,
    started_at: datetime,
    finished_at: datetime | None,
    ok: bool | None,
    error: str | None = None,
) -> None:
    """Journalise l'exécution d'une tâche du collecteur."""
    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO job_runs (job, started_at, finished_at, ok, error)
            VALUES ($1, $2, $3, $4, $5)
            """,
            job,
            started_at,
            finished_at,
            ok,
            error,
        )


async def save_catalog(pool: asyncpg.Pool, catalog) -> None:
    """Met la table `jobs` en accord avec le code, sans toucher à l'état des tâches déjà connues."""
    async with pool.acquire() as conn, conn.transaction():
        await conn.executemany(
            """
            INSERT INTO jobs (name, position, schedule, max_age_s, after, spot)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (name) DO UPDATE SET position = EXCLUDED.position, schedule = EXCLUDED.schedule,
              max_age_s = EXCLUDED.max_age_s, after = EXCLUDED.after, spot = EXCLUDED.spot
            """,
            [(job.name, i, job.schedule, job.max_age_s, list(job.after), list(job.spot)) for i, job in enumerate(catalog)],
        )
        await conn.execute("DELETE FROM jobs WHERE name <> ALL($1::text[])", [job.name for job in catalog])
        # Une tâche encore sans état reprend celui de l'historique, sans attendre son prochain passage.
        await conn.execute(
            """
            UPDATE jobs SET finished_at = run.finished_at, ok = run.ok, error = run.error, last_success = run.last_success,
              duration_s = CASE WHEN run.finished_at >= run.started_at
                THEN extract(epoch FROM run.finished_at - run.started_at) END
            FROM (
              SELECT DISTINCT ON (job) *, max(finished_at) FILTER (WHERE ok) OVER (PARTITION BY job) AS last_success
              FROM job_runs WHERE finished_at IS NOT NULL AND ok IS NOT NULL ORDER BY job, started_at DESC
            ) AS run
            WHERE run.job = jobs.name AND jobs.finished_at IS NULL
            """
        )


async def save_job_states(pool: asyncpg.Pool, states: list[tuple]) -> None:
    """Dernier état des tâches : (nom, fin, durée ou None si rien n'a été téléchargé, réussite, erreur)."""
    async with pool.acquire() as conn:
        await conn.executemany(
            """
            UPDATE jobs SET finished_at = $2, duration_s = coalesce($3, duration_s), ok = $4, error = $5,
              last_success = CASE WHEN $4 THEN $2 ELSE last_success END
            WHERE name = $1
            """,
            states,
        )


async def save_next_runs(pool: asyncpg.Pool, next_runs: dict[str, datetime]) -> None:
    """Prochaine exécution des tâches à heure fixe."""
    async with pool.acquire() as conn:
        await conn.executemany("UPDATE jobs SET next_run = $2 WHERE name = $1", list(next_runs.items()))


async def load_paused(conn) -> set[str]:
    return {row["name"] for row in await conn.fetch("SELECT name FROM jobs WHERE paused")}


async def sync_orders(pool: asyncpg.Pool, active: set[str]) -> tuple[set[str], set[str]]:
    """Publie les tâches en cours et prend les ordres du collecteur : (tâches en pause, tâches demandées)."""
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute(
            """
            UPDATE jobs SET running_since = CASE WHEN name = ANY($1::text[]) THEN now() END
            WHERE (running_since IS NOT NULL) <> (name = ANY($1::text[])) AND name <> 'sauvegarde'
            """,
            list(active),
        )
        requested = await conn.fetch(
            """
            UPDATE jobs SET requested_at = NULL, running_since = now()
            WHERE requested_at IS NOT NULL AND name <> 'sauvegarde' RETURNING name
            """
        )
        paused = await load_paused(conn)
    return paused, {row["name"] for row in requested}


@asynccontextmanager
async def collector_lock(pool: asyncpg.Pool):
    """Prend un verrou consultatif de session sans attendre, libéré si le processus meurt."""
    lock = CollectorLock(pool)
    acquired = await lock.acquire()
    try:
        yield acquired
    finally:
        await lock.release()


class CollectorLock:
    """Verrou consultatif lié à une connexion dédiée, vérifiable à chaque cycle."""

    def __init__(self, pool: asyncpg.Pool):
        self.pool = pool
        self._conn: asyncpg.Connection | None = None

    async def acquire(self, timeout: float = 5.0) -> bool:
        """Tente de prendre le verrou sans attendre ; conserve la connexion si acquis."""
        await self.release()
        conn = await asyncio.wait_for(self.pool.acquire(), timeout=timeout)
        try:
            acquired = await asyncio.wait_for(
                conn.fetchval("SELECT pg_try_advisory_lock($1)", COLLECTOR_LOCK),
                timeout=timeout,
            )
        except Exception:
            await self._safe_release(conn)
            raise
        if not acquired:
            await self._safe_release(conn)
            return False
        self._conn = conn
        return True

    async def verify(self, timeout: float = 3.0) -> str:
        """Vérifie le verrou : 'held', 'db_down' (base injoignable) ou 'lost' (pris ailleurs)."""
        if self._conn is not None:
            try:
                if not self._conn.is_closed():
                    held = await asyncio.wait_for(
                        self._conn.fetchval(
                            """
                            SELECT EXISTS (
                                SELECT 1 FROM pg_locks
                                WHERE locktype = 'advisory'
                                  AND pid = pg_backend_pid()
                                  AND classid = (($1::bigint >> 32) & 4294967295)::oid
                                  AND objid = ($1::bigint & 4294967295)::oid
                                  AND objsubid = 1
                                  AND granted
                            )
                            """,
                            COLLECTOR_LOCK,
                        ),
                        timeout=timeout,
                    )
                    if held:
                        return "held"
            except DB_ERRORS:
                pass
            await self.release()

        try:
            acquired = await self.acquire(timeout=timeout)
        except DB_ERRORS:
            return "db_down"
        return "held" if acquired else "lost"

    async def release(self) -> None:
        """Libère le verrou et rend la connexion au pool."""
        conn, self._conn = self._conn, None
        if conn is None:
            return
        try:
            if not conn.is_closed():
                await conn.execute("SELECT pg_advisory_unlock($1)", COLLECTOR_LOCK)
        except DB_ERRORS:
            pass
        await self._safe_release(conn)

    async def _safe_release(self, conn: asyncpg.Connection) -> None:
        try:
            await self.pool.release(conn)
        except DB_ERRORS:
            pass


async def _cli_migrate() -> None:
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("DATABASE_URL doit être défini")
    pool = await connect(url)
    try:
        applied = await migrate(pool)
        if api_password := os.environ.get("API_PASSWORD"):
            await ensure_api_role(pool, api_password)
        if monitor_password := os.environ.get("VEILLE_PASSWORD"):
            await ensure_monitor_role(pool, monitor_password)
    finally:
        await pool.close()
    if applied:
        print("Migrations appliquées :", ", ".join(applied))
    else:
        print("Base déjà à jour.")


if __name__ == "__main__":
    if sys.argv[1:] == ["migrate"]:
        asyncio.run(_cli_migrate())
    else:
        raise SystemExit("Usage : python -m backend.db migrate")
