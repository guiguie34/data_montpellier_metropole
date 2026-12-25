"""Accès aux fichiers open data, avec cache et repli sur la dernière version connue."""

import asyncio
import logging
import time
from pathlib import Path

import httpx

TAM = "https://gtfsproxy.e-tam.fr/COMMON"
GTFS_URL = f"{TAM}/GTFS.zip"
VEHICLES_URL = f"{TAM}/VehiclePosition.pb"
TRIP_UPDATES_URL = f"{TAM}/TripUpdate.pb"
ALERTS_URL = f"{TAM}/Alert.pb"
PORTAL = "https://data.montpellier3m.fr/sites/default/files/ressources"
TRAM_TRACKS_URL = f"{PORTAL}/MMM_MMM_LigneTram.json"
BUS_TRACKS_URL = f"{PORTAL}/MMM_MMM_BusLigne.json"
BUSTRAM_TRACKS_URL = f"{PORTAL}/MMM_MMM_Bustram.json"  # ligne A, absente du fichier des bus

log = logging.getLogger("uvicorn.error")


class LiveFeed:
    """Un flux rechargé à la demande, au plus une fois par `ttl` secondes.

    Le nombre d'appels à la TaM ne dépend donc pas du nombre d'utilisateurs. En cas de
    panne, la dernière valeur reste servie pendant `max_stale` secondes.
    """

    def __init__(self, client, url, parse, ttl, max_stale=300):
        self.client, self.url, self.parse = client, url, parse
        self.ttl, self.max_stale = ttl, max_stale
        self.value = None
        self.fetched_at = self.tried_at = float("-inf")
        self.lock = asyncio.Lock()

    async def get(self):
        async with self.lock:
            if time.monotonic() - self.tried_at >= self.ttl:
                self.tried_at = time.monotonic()
                try:
                    response = await self.client.get(self.url)
                    response.raise_for_status()
                    self.value = self.parse(response.content)
                    self.fetched_at = time.monotonic()
                except Exception as error:  # réseau, HTTP ou contenu illisible
                    log.warning("Flux indisponible %s : %r", self.url, error)
            if time.monotonic() - self.fetched_at > self.max_stale:
                raise FeedUnavailable(self.url)
            return self.value


class FeedUnavailable(Exception):
    pass


async def download(client: httpx.AsyncClient, url: str, cache: Path) -> bytes:
    """Télécharge un fichier statique ; en cas d'échec, utilise la copie sur disque."""
    try:
        response = await client.get(url, timeout=60)
        response.raise_for_status()
    except httpx.HTTPError as error:
        if not cache.exists():
            raise
        log.warning("Téléchargement impossible (%r), copie locale utilisée : %s", error, cache)
        return cache.read_bytes()
    cache.parent.mkdir(parents=True, exist_ok=True)
    partial = cache.with_suffix(".part")
    partial.write_bytes(response.content)
    partial.replace(cache)
    return response.content
