"""Accès Redis pour l'état temps réel partagé entre le collecteur et l'API."""

import json
import math
import time
import uuid

import redis.asyncio as redis

TTLS = {
    "live:vehicles": 300,
    "live:departures": 300,
    "live:trips": 300,
    "live:alerts": 3600,
    "state:crowding": 7200,
    "collector:heartbeat": 120,
}
PAUSE_KEY = "tam:pause"
STATUS_KEY = "status:jobs"
HEARTBEAT_KEY = "collector:heartbeat"


def _dumps(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def connect(url: str, **kwargs) -> redis.Redis:
    """Crée un client Redis asynchrone."""
    kwargs.setdefault("decode_responses", True)
    return redis.from_url(url, **kwargs)


async def put(client, name: str, value, ttl: int | None = None) -> None:
    """Écrit une valeur JSON avec la durée de vie associée à la clé."""
    if ttl is None and name == PAUSE_KEY:
        if value is None or value <= time.time():
            await client.delete(name)
            return
        await client.set(name, _dumps(value), exat=math.ceil(value))
        return
    ex = TTLS.get(name) if ttl is None else ttl
    await client.set(name, _dumps(value), ex=ex)


async def get(client, name: str):
    """Lit une valeur JSON ; renvoie None si la clé est absente."""
    raw = await client.get(name)
    return None if raw is None else json.loads(raw)


async def put_map(client, name: str, values: dict, ttl: int | None = None) -> None:
    """Remplace tout un hash de façon atomique ; un dict vide supprime la clé."""
    if not values:
        await client.delete(name)
        return
    tmp = f"{name}:tmp:{uuid.uuid4().hex}"
    mapping = {str(k): _dumps(v) for k, v in values.items()}
    ex = TTLS.get(name) if ttl is None else ttl
    async with client.pipeline(transaction=True) as pipe:
        pipe.hset(tmp, mapping=mapping)
        if ex is not None:
            pipe.expire(tmp, ex)
        pipe.rename(tmp, name)
        await pipe.execute()


async def get_field(client, name: str, field: str):
    """Lit un champ JSON d'un hash ; renvoie None s'il est absent."""
    raw = await client.hget(name, str(field))
    return None if raw is None else json.loads(raw)


async def set_status(
    client, job: str, ok: bool, now: float, error=None
) -> None:
    """Met à jour l'état d'une tâche en conservant last_success en cas d'échec."""
    prev = await get_field(client, STATUS_KEY, job) or {}
    if ok:
        entry = {
            "last_success": now,
            "last_error": prev.get("last_error"),
            "error": None,
        }
    else:
        entry = {
            "last_success": prev.get("last_success"),
            "last_error": now,
            "error": None if error is None else str(error),
        }
    await client.hset(STATUS_KEY, job, _dumps(entry))


async def statuses(client) -> dict:
    """Renvoie l'état connu de toutes les tâches."""
    raw = await client.hgetall(STATUS_KEY)
    return {
        (k.decode() if isinstance(k, bytes) else k): json.loads(v)
        for k, v in raw.items()
    }
