import asyncio
import time

import fakeredis
import redis.asyncio as aioredis

from backend import live


def run_with_redis(scenario):
    async def runner():
        client = fakeredis.FakeAsyncRedis(decode_responses=True)
        try:
            return await scenario(client)
        finally:
            await client.aclose()

    return asyncio.run(runner())


def test_connect_returns_async_redis_client():
    async def scenario():
        client = live.connect("redis://127.0.0.1:6379/0")
        try:
            assert isinstance(client, aioredis.Redis)
        finally:
            await client.aclose()

    asyncio.run(scenario())


def test_put_and_get_apply_expected_ttls():
    async def scenario(r):
        assert await live.get(r, "live:vehicles") is None

        await live.put(r, "live:vehicles", {"time": 123, "vehicles": [{"id": "2001"}]})
        assert await live.get(r, "live:vehicles") == {"time": 123, "vehicles": [{"id": "2001"}]}
        assert 290 <= await r.ttl("live:vehicles") <= 300

        await live.put(r, "live:alerts", [{"id": "a1"}])
        assert 3590 <= await r.ttl("live:alerts") <= 3600

        await live.put(r, "state:crowding", {"ok": True})
        assert 7190 <= await r.ttl("state:crowding") <= 7200

        # tam:pause expire à la fin de la pause ; un instant passé efface la clé.
        until = time.time() + 120
        await live.put(r, "tam:pause", until)
        assert await live.get(r, "tam:pause") == until
        assert 115 <= await r.ttl("tam:pause") <= 122

        await live.put(r, "tam:pause", time.time() - 5)
        assert await live.get(r, "tam:pause") is None

    run_with_redis(scenario)


def test_put_map_replaces_atomically_and_empty_clears():
    async def scenario(r):
        await live.put_map(
            r,
            "live:departures",
            {"st1": [{"trip": "T1"}], "st2": [{"trip": "T2"}]},
        )
        assert await live.get_field(r, "live:departures", "st1") == [{"trip": "T1"}]
        assert await live.get_field(r, "live:departures", "inconnue") is None
        assert 290 <= await r.ttl("live:departures") <= 300

        # Remplacement complet : st1 disparaît, st2 change, st3 apparaît, aucune clé temporaire ne traîne.
        await live.put_map(
            r,
            "live:departures",
            {"st2": [{"trip": "T2b"}], "st3": [{"trip": "T3"}]},
        )
        assert await live.get_field(r, "live:departures", "st1") is None
        assert await live.get_field(r, "live:departures", "st2") == [{"trip": "T2b"}]
        assert await live.get_field(r, "live:departures", "st3") == [{"trip": "T3"}]
        assert await r.keys("live:departures:tmp:*") == []
        assert 290 <= await r.ttl("live:departures") <= 300

        # Dictionnaire vide -> clé supprimée.
        await live.put_map(r, "live:departures", {})
        assert await r.exists("live:departures") == 0
        assert await live.get_field(r, "live:departures", "st2") is None

        await live.put_map(r, "live:trips", {"T1": {"stops": []}})
        assert await live.get_field(r, "live:trips", "T1") == {"stops": []}
        assert 290 <= await r.ttl("live:trips") <= 300

    run_with_redis(scenario)


def test_set_status_preserves_last_success_on_failure():
    async def scenario(r):
        assert await live.statuses(r) == {}

        await live.set_status(r, "vehicles", True, 100.0)
        assert await live.statuses(r) == {
            "vehicles": {"last_success": 100.0, "last_error": None, "error": None}
        }

        # Échec : last_success d'avant est conservé.
        await live.set_status(r, "vehicles", False, 150.0, error="HTTP 503")
        assert (await live.statuses(r))["vehicles"] == {
            "last_success": 100.0,
            "last_error": 150.0,
            "error": "HTTP 503",
        }

        # Retour à la normale : last_success avance, error redevient None.
        await live.set_status(r, "vehicles", True, 200.0)
        assert (await live.statuses(r))["vehicles"] == {
            "last_success": 200.0,
            "last_error": 150.0,
            "error": None,
        }

        # Tâche en échec dès le premier essai.
        await live.set_status(r, "alerts", False, 50.0, error="timeout")
        assert (await live.statuses(r))["alerts"] == {
            "last_success": None,
            "last_error": 50.0,
            "error": "timeout",
        }

        # status:jobs n'a pas d'expiration.
        assert await r.ttl("status:jobs") == -1

    run_with_redis(scenario)
