"""Fabrique web/elastique/city.json : le fond de ville, en traits que la page peut déformer.

    uv run python -m tools.build_city

Source : tuiles vectorielles OpenFreeMap (© OpenMapTiles, données OpenStreetMap, ODbL). Les points
sont en mètres autour de CENTRE (x vers l'est, y vers le sud), chaque tracé étant codé en écarts.
"""

import gzip
import json
import math
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

CENTRE = 3.8795, 43.6086
WEST, SOUTH, EAST, NORTH = 3.655, 43.495, 4.085, 43.775
ZOOM = 13
METRES = 111_320
TARGET = Path(__file__).resolve().parent.parent / "web" / "elastique" / "city.json"
ROADS = {
    **dict.fromkeys(["motorway", "trunk", "primary"], "major"),
    **dict.fromkeys(["secondary", "tertiary"], "medium"),
    "minor": "minor",
}


def varint(data, i):
    value = shift = 0
    while True:
        byte = data[i]
        i += 1
        value |= (byte & 127) << shift
        if byte < 128:
            return value, i
        shift += 7


def fields(data):
    """Champs d'un message protobuf : (numéro, valeur)."""
    i = 0
    while i < len(data):
        key, i = varint(data, i)
        kind = key & 7
        if kind == 0:
            value, i = varint(data, i)
        else:
            size, i = varint(data, i) if kind == 2 else ({1: 8, 5: 4}[kind], i)
            value, i = data[i : i + size], i + size
        yield key >> 3, value


def packed(data):
    i, values = 0, []
    while i < len(data):
        value, i = varint(data, i)
        values.append(value)
    return values


def geometry(codes):
    parts, x, y, i = [], 0, 0, 0
    while i < len(codes):
        command, count = codes[i] & 7, codes[i] >> 3
        i += 1
        if command == 7:
            continue
        for _ in range(count):
            dx, dy = codes[i], codes[i + 1]
            i += 2
            x += (dx >> 1) ^ -(dx & 1)
            y += (dy >> 1) ^ -(dy & 1)
            if command == 1:
                parts.append([])
            parts[-1].append((x, y))
    return parts


def features(tile):
    """(couche, classe, est un polygone, tracés, étendue) de chaque objet d'une tuile."""
    for number, layer in fields(tile):
        if number != 3:
            continue
        name, keys, values, extent, found = "", [], [], 4096, []
        for field, value in fields(layer):
            if field == 1:
                name = value.decode()
            elif field == 2:
                found.append(value)
            elif field == 3:
                keys.append(value.decode())
            elif field == 4:
                values.append(next((v.decode() for f, v in fields(value) if f == 1), None))
            elif field == 5:
                extent = value
        for feature in found:
            content = dict(fields(feature))
            tags = packed(content.get(2, b""))
            named = {keys[k]: values[v] for k, v in zip(tags[::2], tags[1::2])}
            yield name, named.get("class"), content.get(3) == 3, geometry(packed(content[4])), extent


def simplify(points, tolerance):
    if len(points) < 3:
        return points
    (ax, ay), (bx, by) = points[0], points[-1]
    span = math.hypot(bx - ax, by - ay)

    def gap(p):
        if not span:
            return math.hypot(p[0] - ax, p[1] - ay)
        return abs((bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax)) / span

    far = max(range(1, len(points) - 1), key=lambda i: gap(points[i]))
    if gap(points[far]) <= tolerance:
        return [points[0], points[-1]]
    return simplify(points[: far + 1], tolerance)[:-1] + simplify(points[far:], tolerance)


def tiny(ring):
    return all(max(v) - min(v) < 150 for v in zip(*ring))


def inside_tile(line, extent):
    """Les tuiles débordent un peu les unes sur les autres : on ne garde que ce qui est dedans."""
    kept = []
    for a, b in zip(line, line[1:]):
        x, y = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
        if 0 <= x <= extent and 0 <= y <= extent:
            if not kept or kept[-1][-1] != a:
                kept.append([a])
            kept[-1].append(b)
    return kept


def main():
    count = 2**ZOOM

    def column(lon):
        return int((lon + 180) / 360 * count)

    def row(lat):
        return int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * count)

    def metres(tile_x, tile_y, extent, point):
        lon = (tile_x + point[0] / extent) / count * 360 - 180
        turn = math.pi * (1 - 2 * (tile_y + point[1] / extent) / count)
        lat = math.degrees(math.atan(math.sinh(turn)))
        x = (lon - CENTRE[0]) * math.cos(math.radians(CENTRE[1])) * METRES
        return round(x), round((CENTRE[1] - lat) * METRES)

    tiles = [
        (x, y)
        for x in range(column(WEST), column(EAST) + 1)
        for y in range(row(NORTH), row(SOUTH) + 1)
    ]
    city = {"major": [], "medium": [], "minor": [], "water": [], "green": []}
    with httpx.Client(timeout=60, headers={"User-Agent": "transit-research/1.0"}) as client:
        source = client.get("https://tiles.openfreemap.org/planet").raise_for_status().json()

        def load(tile):
            url = source["tiles"][0].format(z=ZOOM, x=tile[0], y=tile[1])
            content = client.get(url).raise_for_status().content
            return gzip.decompress(content) if content[:2] == b"\x1f\x8b" else content

        with ThreadPoolExecutor(4) as pool:
            loaded = list(pool.map(load, tiles))

    for (x, y), content in zip(tiles, loaded):
        for layer, kind, polygon, parts, extent in features(content):
            if layer == "transportation" and not polygon:
                group, tolerance = ROADS.get(kind), 5
                parts = [piece for part in parts for piece in inside_tile(part, extent)]
            elif layer == "water" and polygon:
                group, tolerance = "water", 8
            elif polygon and (layer == "park" or (layer == "landcover" and kind in ("wood", "grass"))):
                group, tolerance = "green", 25
            else:
                continue
            if group is None:
                continue
            for part in parts:
                line = simplify([metres(x, y, extent, p) for p in part], tolerance)
                if len(line) < (3 if polygon else 2) or (group == "green" and tiny(line)):
                    continue
                flat = [*line[0]]
                for a, b in zip(line, line[1:]):
                    flat += [b[0] - a[0], b[1] - a[1]]
                city[group].append(flat)
    TARGET.write_text(json.dumps({"centre": CENTRE, **city}, separators=(",", ":")))
    print({k: (len(v), sum(map(len, v)) // 2) for k, v in city.items()}, TARGET.stat().st_size)


if __name__ == "__main__":
    main()
