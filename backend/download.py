"""Téléchargements bornés : une source externe ne peut ni remplir la mémoire, ni faire attendre sans fin."""

import asyncio
import io
import zipfile

import httpx

MEGA = 1_000_000
MAX_BYTES = 30 * MEGA
MAX_FEED_BYTES = 20 * MEGA
MAX_GTFS_BYTES = 50 * MEGA
MAX_TOURISM_BYTES = 150 * MEGA
TOTAL_S = 180  # durée totale, alors que les délais de httpx valent pour chaque lecture

# Une petite archive peut en contenir une énorme (TaM : 38 Mo décompressés, SNCF : 77 Mo).
MAX_ZIP_FILES = 100
MAX_ZIP_BYTES = 250 * MEGA


class TooLarge(ValueError):
    """La source envoie bien plus que ce qu'elle devrait."""


async def https_only(request: httpx.Request) -> None:
    """Refuse toute adresse non chiffrée : une redirection pourrait viser un service interne."""
    if request.url.scheme != "https":
        raise httpx.UnsupportedProtocol("Adresse non chiffrée refusée", request=request)


async def download(
    client: httpx.AsyncClient,
    url: str,
    *,
    max_bytes: int = MAX_BYTES,
    total_s: float = TOTAL_S,
    write=None,
    **kwargs,
) -> tuple[httpx.Response, bytes]:
    """Réponse et contenu décompressé (vide en cas d'erreur, ou s'il est confié à `write`)."""
    async with asyncio.timeout(total_s), client.stream("GET", url, **kwargs) as response:
        body = bytearray()
        if response.is_success:
            size = 0
            async for chunk in response.aiter_bytes():
                size += len(chunk)
                if size > max_bytes:
                    raise TooLarge(f"Plus de {max_bytes // MEGA} Mo reçus")
                (write or body.extend)(chunk)
        return response, bytes(body)


def open_zip(content: bytes) -> zipfile.ZipFile:
    """Ouvre une archive après avoir vérifié la taille annoncée, que `zipfile` ne laisse pas dépasser."""
    archive = zipfile.ZipFile(io.BytesIO(content))
    files = archive.infolist()
    if len(files) > MAX_ZIP_FILES or sum(f.file_size for f in files) > MAX_ZIP_BYTES:
        archive.close()
        raise TooLarge("Archive démesurée une fois décompressée")
    return archive
