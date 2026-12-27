import asyncio
from datetime import datetime, timezone
from email.utils import format_datetime

import httpx
import pytest

from backend.tam import MAX_PAUSE_S, TamClient, TamPaused, next_delay

URL_A = "https://tam.test/VehiclePosition.pb"
URL_B = "https://tam.test/TripUpdate.pb"


class FakeClock:
    def __init__(self, now: float = 1_800_000_000.0):
        self.now = now

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


def test_conditional_get_304_and_forget():
    async def scenario():
        clock = FakeClock()
        seen_headers = []
        lm = "Wed, 21 Oct 2026 07:28:00 GMT"
        step = 0

        def handler(request):
            nonlocal step
            step += 1
            seen_headers.append(request.headers.get("if-modified-since"))
            if step == 1:
                return httpx.Response(200, content=b"v1", headers={"Last-Modified": lm})
            if step == 2:
                return httpx.Response(304, headers={"Last-Modified": "Thu, 01 Jan 1970 00:00:00 GMT"})
            return httpx.Response(200, content=b"v2", headers={"Last-Modified": lm})

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            tam = TamClient(client, clock=clock)
            assert await tam.fetch(URL_A) == b"v1"
            assert await tam.fetch(URL_A) is None  # 304
            # Le Last-Modified d'une 304 ne remplace pas celui du 200.
            assert await tam.fetch(URL_A) == b"v2"
            assert seen_headers == [None, lm, lm]

            tam.forget(URL_A)
            assert tam.last_modified_at(URL_A) is None
            assert tam.last_modified(URL_A) is None
            assert await tam.fetch(URL_A) == b"v2"
            assert seen_headers[-1] is None

            tam.remember(URL_B, lm)
            assert tam.last_modified(URL_B) == lm
            assert tam.last_modified_at(URL_B) is not None
            tam.remember(URL_B, None)
            assert tam.last_modified(URL_B) is None

    asyncio.run(scenario())


def test_429_shared_pause_backoff_and_reset():
    async def scenario():
        clock = FakeClock(1000.0)
        calls = 0
        status = 429

        def handler(request):
            nonlocal calls
            calls += 1
            return httpx.Response(status, content=b"ok" if status == 200 else b"")

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            tam = TamClient(client, clock=clock)

            # Progression 60, 120, 300, puis plafond à 300.
            for expected in (60, 120, 300, 300):
                before = calls
                with pytest.raises(TamPaused) as exc:
                    await tam.fetch(URL_A)
                assert exc.value.until == clock.now + expected
                assert tam.paused_until == clock.now + expected
                assert calls == before + 1

                # Aucune requête réseau pendant la pause, même sur une autre URL.
                clock.advance(expected - 1)
                with pytest.raises(TamPaused):
                    await tam.fetch(URL_B)
                assert calls == before + 1
                clock.advance(1)

            # Un 200 remet la progression à zéro.
            status = 200
            assert await tam.fetch(URL_A) == b"ok"
            status = 429
            with pytest.raises(TamPaused) as exc:
                await tam.fetch(URL_A)
            assert exc.value.until == clock.now + 60

            # Un 304 remet aussi la progression à zéro.
            clock.advance(60)
            status = 304
            assert await tam.fetch(URL_A) is None
            status = 429
            with pytest.raises(TamPaused) as exc:
                await tam.fetch(URL_A)
            assert exc.value.until == clock.now + 60

    asyncio.run(scenario())


def test_429_retry_after_seconds_http_date_and_cap():
    async def scenario():
        clock = FakeClock(1_800_000_000.0)
        headers_queue = [
            {"Retry-After": "45"},
            {"Retry-After": format_datetime(datetime.fromtimestamp(clock.now + 45 + 90, timezone.utc), usegmt=True)},
            {"Retry-After": "99999"},
            {"Retry-After": "invalide"},
            {"Retry-After": "-10"},
        ]

        def handler(request):
            return httpx.Response(429, headers=headers_queue.pop(0))

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            tam = TamClient(client, clock=clock)

            with pytest.raises(TamPaused) as exc:
                await tam.fetch(URL_A)
            assert exc.value.until == clock.now + 45
            clock.advance(45)

            with pytest.raises(TamPaused) as exc:
                await tam.fetch(URL_A)
            assert exc.value.until == pytest.approx(clock.now + 90)
            clock.advance(90)

            with pytest.raises(TamPaused) as exc:
                await tam.fetch(URL_A)
            assert exc.value.until == clock.now + MAX_PAUSE_S
            clock.advance(MAX_PAUSE_S)

            # Retry-After illisible ou négatif -> repli sur la progression (ici déjà au 4e 429 -> 300 s).
            with pytest.raises(TamPaused) as exc:
                await tam.fetch(URL_A)
            assert exc.value.until == clock.now + 300
            clock.advance(300)

            with pytest.raises(TamPaused) as exc:
                await tam.fetch(URL_A)
            assert exc.value.until == clock.now + 300

    asyncio.run(scenario())


def test_paused_until_is_writable_and_blocks_requests():
    async def scenario():
        clock = FakeClock(500.0)
        calls = 0

        def handler(request):
            nonlocal calls
            calls += 1
            return httpx.Response(200, content=b"ok")

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            tam = TamClient(client, clock=clock)
            tam.paused_until = 560.0
            with pytest.raises(TamPaused) as exc:
                await tam.fetch(URL_A)
            assert exc.value.until == 560.0
            assert calls == 0
            clock.advance(60)
            assert await tam.fetch(URL_A) == b"ok"
            assert calls == 1

    asyncio.run(scenario())


def test_other_http_and_network_errors_propagate():
    async def scenario():
        clock = FakeClock()

        def handler(request):
            if "boom" in str(request.url):
                raise httpx.ConnectError("down", request=request)
            return httpx.Response(503, headers={"Last-Modified": "Wed, 21 Oct 2026 07:28:00 GMT"})

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            tam = TamClient(client, clock=clock)
            with pytest.raises(httpx.HTTPStatusError):
                await tam.fetch(URL_A)
            assert tam.last_modified_at(URL_A) is None
            with pytest.raises(httpx.ConnectError):
                await tam.fetch("https://tam.test/boom")

    asyncio.run(scenario())


def test_concurrent_fetches_are_serialized():
    async def scenario():
        clock = FakeClock(1000.0)
        in_flight = 0
        max_in_flight = 0
        calls = 0

        async def handler(request):
            nonlocal in_flight, max_in_flight, calls
            calls += 1
            in_flight += 1
            max_in_flight = max(max_in_flight, in_flight)
            await asyncio.sleep(0.01)
            in_flight -= 1
            return httpx.Response(429, headers={"Retry-After": "30"})

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            tam = TamClient(client, clock=clock)
            results = await asyncio.gather(
                tam.fetch(URL_A), tam.fetch(URL_B), return_exceptions=True
            )
            assert max_in_flight == 1
            # Le second appel voit la pause posée par le premier et n'interroge pas le réseau.
            assert calls == 1
            assert all(isinstance(r, TamPaused) for r in results)

    asyncio.run(scenario())


def test_next_delay_follows_the_publications_without_drifting():
    published = 1000.0  # servi vers 1016, le suivant vers 1046
    assert next_delay(None, published) == 30.0
    assert next_delay(published, 1016.0) == 30.0
    assert next_delay(published, 1019.0) == 27.0  # calcul un peu long : on ne dérive pas
    assert next_delay(published, 1027.0) == 19.0  # relance après un retard : retour à l'heure
    assert next_delay(published, 1040.0) == 36.0  # trop proche : la publication d'après
    for now in range(900, 1700):  # horloge décalée ou flux figé : jamais d'appels rapprochés
        assert 15 <= next_delay(published, float(now)) < 45
