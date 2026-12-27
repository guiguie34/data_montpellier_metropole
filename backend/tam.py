"""Client HTTP unique vers les flux open data de la TaM, avec cache conditionnel et pause 429."""

import asyncio
import math
import time
from datetime import timezone
from email.utils import parsedate_to_datetime

import httpx

from .download import MAX_FEED_BYTES, download

BACKOFF_S = (60, 120, 300)
MAX_PAUSE_S = 3600
TOTAL_S = 60  # les appels sont en file : un envoi interminable bloquerait tous les suivants
PUBLISH_MARGIN_S = 2


class TamPaused(Exception):
    """La TaM a demandé une pause (429) ; aucune requête n'est envoyée d'ici `until`."""

    def __init__(self, until: float):
        self.until = until
        super().__init__(f"TaM en pause jusqu'à {until}")


def _parse_http_date(value: str) -> float | None:
    try:
        moment = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return None
    if moment is None:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.timestamp()


def retry_after(header: str | None, now: float) -> float | None:
    """Durée demandée par Retry-After (secondes ou date HTTP), bornée à MAX_PAUSE_S."""
    if not header:
        return None
    raw = header.strip()
    try:
        delay = float(raw)
    except ValueError:
        target = _parse_http_date(raw)
        if target is None:
            return None
        delay = target - now
    if not math.isfinite(delay) or delay <= 0:
        return None
    return min(delay, float(MAX_PAUSE_S))


class TamClient:
    """Point de passage unique vers la TaM, sérialisé et respectueux des 304 et 429."""

    def __init__(self, client: httpx.AsyncClient, clock=time.time):
        self.client = client
        self.clock = clock
        self.paused_until: float = 0.0
        self._last_modified: dict[str, str] = {}
        self._streak = 0
        self._lock = asyncio.Lock()

    async def fetch(
        self, url: str, *, max_bytes: int = MAX_FEED_BYTES, total_s: float = TOTAL_S, **kwargs
    ) -> bytes | None:
        """Télécharge `url` si modifiée ; None si 304, lève TamPaused si 429 ou en pause."""
        async with self._lock:
            now = self.clock()
            if now < self.paused_until:
                raise TamPaused(self.paused_until)
            headers = dict(kwargs.pop("headers", None) or {})
            if url in self._last_modified:
                headers.setdefault("If-Modified-Since", self._last_modified[url])
            response, content = await download(
                self.client, url, max_bytes=max_bytes, total_s=total_s, headers=headers, **kwargs
            )
            if response.status_code == 304:
                self._streak = 0
                return None
            if response.status_code == 429:
                self._streak += 1
                now = self.clock()
                delay = retry_after(response.headers.get("retry-after"), now)
                if delay is None:
                    delay = float(BACKOFF_S[min(self._streak - 1, len(BACKOFF_S) - 1)])
                self.paused_until = now + delay
                raise TamPaused(self.paused_until)
            response.raise_for_status()
            self._streak = 0
            if response.status_code == 200:
                if last_modified := response.headers.get("last-modified"):
                    self._last_modified[url] = last_modified
                else:
                    self._last_modified.pop(url, None)
            return content

    def forget(self, url: str) -> None:
        """Oublie le Last-Modified de `url`, pour retélécharger un contenu illisible."""
        self._last_modified.pop(url, None)

    def remember(self, url: str, last_modified: str | None) -> None:
        """Mémorise un Last-Modified connu (ex. relu depuis la base au démarrage)."""
        if last_modified:
            self._last_modified[url] = last_modified
        else:
            self._last_modified.pop(url, None)

    def last_modified(self, url: str) -> str | None:
        """En-tête Last-Modified mémorisé pour `url`, ou None."""
        return self._last_modified.get(url)

    def last_modified_at(self, url: str) -> float | None:
        """Horodatage Unix du dernier Last-Modified connu pour `url`."""
        header = self._last_modified.get(url)
        return _parse_http_date(header) if header else None


def next_delay(
    last_modified: float | None, now: float, period: float = 35, minimum: float = 10
) -> float:
    """Attente avant le prochain relevé, calée juste après la prochaine publication attendue."""
    cap = max(minimum, period + PUBLISH_MARGIN_S)
    if last_modified is None:
        return float(max(minimum, period))
    wait = last_modified + period + PUBLISH_MARGIN_S - now
    return float(min(cap, max(minimum, wait)))
