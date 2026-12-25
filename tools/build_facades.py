"""Habille des façades de la maquette avec de vraies photos de rue (Panoramax, licence Etalab 2.0).

    uv run --group maquette python -m tools.build_facades

À lancer après tools.build_model. Les photos à 360° du relevé de la Métropole ont une position
précise mais une orientation approximative : on la retrouve en superposant la ligne des toits de la
maquette à celle de la photo. Chaque mur est ensuite redressé depuis plusieurs photos ; ce qui
diffère d'une vue à l'autre (passants, mâts, parasols) est écarté.
"""

import io
import json
import math
import os
import tempfile
import urllib.request
import warnings
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool

# Un seul fil de calcul par processus : ils se gêneraient.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402
from scipy import ndimage  # noqa: E402
from scipy.optimize import least_squares  # noqa: E402

from tools.build_model import CACHE, COLUMNS, OUT, ROWS, SOUTH, TILE, WEST, WORK, buildings, newell, replaced, triangles  # noqa: E402
from tools.build_model import lambert as to_lambert  # noqa: E402

SERVER = "https://panoramax.ign.fr/api"
PLACE = (3.8783, 43.6075, 3.8817, 43.6097)  # la Comédie : ouest, sud, est, nord
CENTRE = (771_040.0, 6_279_234.0)  # Lambert 93 ; origine des calculs et du fichier produit
REACH = 130  # m ; façades habillées autour du centre
SPACING = 9  # m entre deux photos d'un même passage
STORE = CACHE / "panoramax"

TEXEL = 0.035  # m
UNIT = 0.02  # m ; comme la maquette, pour que les murs coïncident
STREET = 3.45  # m ; hauteur du rez-de-chaussée dessiné par surfaces.js
ATLAS = 4096
STONE = np.array([200.0, 188.0, 167.0])  # teinte moyenne visée, sous une lumière neutre
ODD = 0.044  # part de couleurs étrangères au-delà de laquelle un mur garde sa façade dessinée
LOW, HIGH, FINE = -24, 76, 4  # carte des distances : degrés de hauteur, pas par degré


# ---------- Photos ----------


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": "transit-research/1.0"})
    with urllib.request.urlopen(request, timeout=60) as answer:
        return answer.read()


def ratio(text):
    top, _, bottom = text.partition("/")
    return float(top) / float(bottom or 1)


def catalogue():
    """Toutes les photos à 360° de la place : le serveur plafonne à 1000 par demande."""
    cache = STORE / "catalogue.json"
    if cache.exists():
        return json.loads(cache.read_text())
    west, south, east, north = PLACE
    found = {}
    for i in range(3):
        for j in range(3):
            box = [west + (east - west) * i / 3, south + (north - south) * j / 3,
                   west + (east - west) * (i + 1) / 3, south + (north - south) * (j + 1) / 3]
            answer = json.loads(fetch(f"{SERVER}/search?limit=1000&bbox=" + ",".join(f"{v:.6f}" for v in box)))
            for item in answer["features"]:
                facts = item["properties"]
                height = facts["exif"].get("Exif.GPSInfo.GPSAltitude")
                if facts["pers:interior_orientation"].get("field_of_view") != 360 or not height:
                    continue
                x, y = to_lambert(*item["geometry"]["coordinates"])
                found[item["id"]] = {
                    "id": item["id"], "x": x - CENTRE[0], "y": y - CENTRE[1], "z": ratio(height),
                    "azimuth": facts.get("view:azimuth") or 0, "time": facts["datetime"],
                    "licence": facts["license"], "producer": facts["geovisio:producer"],
                    "sd": item["assets"]["sd"]["href"], "hd": item["assets"]["hd"]["href"],
                }
    photos = sorted(found.values(), key=lambda p: p["time"])
    cache.write_text(json.dumps(photos))
    return photos


def choose(photos, soil):
    """Photos espacées, prises en surface : une route passe sous la place."""
    chosen = []
    for photo in photos:
        row, column = round(photo["y"] + CENTRE[1] - SOUTH), round(photo["x"] + CENTRE[0] - WEST)
        if not 1 < photo["z"] - soil[row, column] < 5 or photo["licence"] != "etalab-2.0":
            continue
        same = (c for c in chosen if c["time"][:10] == photo["time"][:10])
        if all(math.hypot(photo["x"] - c["x"], photo["y"] - c["y"]) > SPACING for c in same):
            chosen.append(photo)
    return chosen


def picture(photo, size):
    path = STORE / f"{photo['id']}-{size}.jpg"
    if not path.exists():
        path.write_bytes(fetch(photo[size]))
    return Image.open(io.BytesIO(path.read_bytes())).convert("RGB")


# ---------- Murs de la maquette ----------


def walls(city):
    """Triangles autour de la place, et le mur dont chacun fait partie."""
    corners, owners, faces = [], [], []
    shift = np.array([*CENTRE, 0])
    for number, surfaces in enumerate(city):
        x, y = surfaces[0][1][0][0][:2]
        if math.hypot(x - CENTRE[0], y - CENTRE[1]) > 320:
            continue
        base = min(ring[:, 2].min() for _, (ring, *_) in surfaces)
        for kind, rings in surfaces:
            normal = newell(rings[0])
            area = np.linalg.norm(normal)
            if kind == "Ground" or area < 0.06:
                continue
            flat, order = triangles(rings, normal / area)
            if not len(order):
                continue
            corners.append(flat[order] - shift)
            owners.append(np.full(len(order), len(faces)))
            faces.append({"building": number, "base": base, "normal": normal / area, "area": area / 2})
    return np.concatenate(corners), np.concatenate(owners), faces


# ---------- Orientation des photos ----------


def turn(yaw, pitch, roll):
    """Du repère de la ville à celui de l'appareil."""
    (cy, cp, cr), (sy, sp, sr) = np.cos(np.radians([yaw, pitch, roll])), np.sin(np.radians([yaw, pitch, roll]))
    heading = np.array([[cy, -sy, 0], [sy, cy, 0], [0, 0, 1]])
    return np.array([[cr, 0, sr], [0, 1, 0], [-sr, 0, cr]]) @ np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]]) @ heading


def edge_points(corners):
    ends = np.concatenate([corners[:, [i, (i + 1) % 3]] for i in range(3)])
    ends = ends[ends[:, :, 2].min(1) > 34]
    count = np.clip(np.ceil(np.linalg.norm(ends[:, 1] - ends[:, 0], axis=1) / 0.35), 1, 60).astype(int)
    which = np.repeat(np.arange(len(ends)), count)
    share = (np.arange(count.sum()) - np.repeat(np.cumsum(count) - count, count)) / count[which]
    return (ends[which, 0] + (ends[which, 1] - ends[which, 0]) * share[:, None]).astype(np.float32)


def model_skyline(photo, points):
    """Hauteur des toits, en degrés, par demi-degré d'azimut."""
    way = points - [photo["x"], photo["y"], photo["z"]]
    azimuth = np.degrees(np.arctan2(way[:, 0], way[:, 1])) % 360
    skyline = np.full(720, -5.0)
    np.maximum.at(skyline, (azimuth * 2).astype(int) % 720, np.degrees(np.arctan2(way[:, 2], np.hypot(way[:, 0], way[:, 1]))))
    return skyline


def photo_skyline(image):
    """Première rupture de couleur en descendant depuis le ciel, par quart de degré."""
    pixels = ndimage.gaussian_filter(np.asarray(image.resize((1440, 720)), float), (1, 1, 0))
    sky, rows, open_ = pixels[60:90].mean(0), np.full(1440, 420.0), np.ones(1440, bool)
    for row in range(90, 420):
        stop = open_ & (np.abs(pixels[row] - sky).max(1) > 16)
        rows[stop] = row
        open_ &= ~stop
        sky[open_] = sky[open_] * 0.8 + pixels[row][open_] * 0.2
    return 90 - rows / 4


def orient(job):
    photo, points = job
    seen, wanted = photo_skyline(picture(photo, "sd")), model_skyline(photo, points)
    above = wanted > 3
    azimuth, height = np.radians(np.arange(720) / 2 + 0.25)[above], np.radians(wanted[above])
    ways = np.column_stack([np.sin(azimuth) * np.cos(height), np.cos(azimuth) * np.cos(height), np.sin(height)])

    def gap(angles):
        way = ways @ turn(*angles).T
        column = (np.degrees(np.arctan2(way[:, 0], way[:, 1])) + 180) * 4
        return np.interp(column % 1440, np.arange(1440), seen) - np.degrees(np.arcsin(np.clip(way[:, 2], -1, 1)))

    start = min(range(360), key=lambda yaw: np.minimum(np.abs(gap((yaw, 0, 0))), 4).mean())
    angles = (start, 0, 0)
    for scale in (2, 0.6):
        angles = least_squares(gap, angles, loss="cauchy", f_scale=scale, diff_step=1e-3).x
    left = np.abs(gap(angles))
    return {**photo, "angles": list(angles), "gap": float(np.median(left)), "close": float((left < 0.7).mean())}


# ---------- Ce que voit chaque photo ----------


def distances(job):
    """Distance du premier mur dans chaque direction, pour savoir ce qui est caché."""
    photo, corners = job
    points = corners - [photo["x"], photo["y"], photo["z"]]
    points = points[np.hypot(points[..., 0], points[..., 1]).min(1) < 150]
    rows, columns = (HIGH - LOW) * FINE, 360 * FINE
    depth = np.full((rows, columns), 1e4, np.float32)
    azimuth = np.degrees(np.arctan2(points[..., 0], points[..., 1]))
    first = azimuth[:, 0]
    spread = (azimuth - first[:, None] + 180) % 360 - 180
    height = np.degrees(np.arctan2(points[..., 2], np.hypot(points[..., 0], points[..., 1])))
    normals = np.cross(points[:, 1] - points[:, 0], points[:, 2] - points[:, 0])
    planes = (normals * points[:, 0]).sum(1)
    left = np.floor((first + spread.min(1)) * FINE - 0.5).astype(int)
    right = np.ceil((first + spread.max(1)) * FINE + 0.5).astype(int)
    low = np.clip(np.floor((height.min(1) - LOW) * FINE - 0.5).astype(int), 0, rows)
    high = np.clip(np.ceil((height.max(1) - LOW + 1) * FINE + 0.5).astype(int), 0, rows)
    tilt = np.radians((np.arange(rows) + 0.5) / FINE + LOW)
    for i in np.flatnonzero((high > low) & (right - left < 170 * FINE)):
        across = np.arange(left[i], right[i] + 1)
        angle, up = np.radians((across + 0.5) / FINE), tilt[low[i]:high[i], None]
        way = np.stack(np.broadcast_arrays(np.cos(up) * np.sin(angle), np.cos(up) * np.cos(angle), np.sin(up)), -1)
        with np.errstate(all="ignore"):
            reach = planes[i] / (way @ normals[i])
            hit = way * reach[..., None]
            inside = reach > 0.5
            for a in range(3):
                side = points[i, (a + 1) % 3] - points[i, a]
                inside &= np.cross(side, hit - points[i, a]) @ normals[i] >= -1e-6 * abs(planes[i])
        y, x = np.nonzero(inside)
        np.minimum.at(depth, (y + low[i], across[x] % columns), reach[y, x])
    return depth


VIEWS = []


def open_views(views, folder):
    """Partagé par chaque processus : les images restent sur le disque, lues à la demande."""
    for photo, depth in views:
        VIEWS.append({
            "eye": np.array([photo["x"], photo["y"], photo["z"]]), "turn": turn(*photo["angles"]),
            "depth": depth, "image": np.load(f"{folder}/{photo['id']}.npy", mmap_mode="r"),
        })


def visible(view, points, normal):
    """Points vus sans obstacle, et assez de face pour que la photo soit nette."""
    way = points - view["eye"]
    far = np.linalg.norm(way, axis=-1)
    column = (np.degrees(np.arctan2(way[..., 0], way[..., 1])) % 360 * FINE).astype(int) % (360 * FINE)
    height = np.degrees(np.arcsin(way[..., 2] / far))
    row = np.clip(((height - LOW) * FINE).astype(int), 1, (HIGH - LOW) * FINE - 2)
    depth = view["depth"]
    wall = np.maximum(np.maximum(depth[row, column], depth[row - 1, column]),
                      np.maximum(depth[row, (column + 1) % depth.shape[1]], depth[row, column - 1]))
    facing = -(way @ normal) / far
    clear = (far < wall + 0.25 + 0.01 * far) & (height > LOW + 0.5) & (height < HIGH - 0.5)
    return clear & (facing / far > 0.0085), facing, far


def look(view, points):
    way = (points - view["eye"]) @ view["turn"].T
    image = view["image"]
    height, width = image.shape[:2]
    x = (np.degrees(np.arctan2(way[..., 0], way[..., 1])) + 180) / 360 * width - 0.5
    y = (90 - np.degrees(np.arcsin(way[..., 2] / np.linalg.norm(way, axis=-1)))) / 180 * height - 0.5
    left, top = np.floor(x).astype(int), np.clip(np.floor(y).astype(int), 0, height - 2)
    fx, fy = ((x - left)[..., None]).astype(np.float32), ((y - top)[..., None]).astype(np.float32)
    right, left = (left + 1) % width, left % width
    return ((image[top, left] * (1 - fx) + image[top, right] * fx) * (1 - fy)
            + (image[top + 1, left] * (1 - fx) + image[top + 1, right] * fx) * fy)


# ---------- Assemblage d'un mur ----------


def relight(colors, seen):
    """Ramène les zones au soleil et à l'ombre à une même lumière neutre."""
    step = 4
    rough = colors[::step, ::step].mean(-1)
    reach = max(3, round(1.0 / (TEXEL * step)))
    size = tuple(min(reach, max(1, n // 2) * 2 + 1) for n in rough.shape)
    # Fermeture : la clarté du mur autour des fenêtres, sans les fenêtres.
    wall = ndimage.gaussian_filter(ndimage.grey_closing(rough, size), 1.2)
    grid = np.meshgrid(*(np.arange(n) / step for n in colors.shape[:2]), indexing="ij")
    wall = ndimage.map_coordinates(wall, grid, order=1, mode="nearest")
    middle = np.median(wall[seen])
    gain = (STONE.mean() / np.maximum(wall, 12)) ** 0.85
    gain = np.clip(gain, 0.5 * STONE.mean() / middle, 1.3 * STONE.mean() / middle)
    sunny = 1 / (1 + np.exp(-(wall - 195) / 9))
    tint = np.ones_like(colors)
    for part, share in ((sunny > 0.5, sunny), (sunny <= 0.5, 1 - sunny)):
        chosen = colors[part & seen]
        if len(chosen) < 40:
            continue
        color = np.median(chosen, 0) + 4
        fix = np.clip((STONE / STONE.mean()) / (color / color.mean()), 0.7, 1.4)
        tint += share[..., None] * (fix - 1) * 0.8
    return colors * gain[..., None] * tint


def slip(reference, image, both):
    """Décalage restant entre deux vues d'un même mur, en pixels, et sa fiabilité."""
    outlines = []
    for picture_ in (reference, image):
        smooth = ndimage.gaussian_filter(picture_, 1)
        outline = np.hypot(ndimage.sobel(smooth, 0), ndimage.sobel(smooth, 1))
        outlines.append((outline - outline[both].mean()) * both)
    a, b = outlines
    match = np.fft.irfft2(np.fft.rfft2(a) * np.conj(np.fft.rfft2(b)), a.shape)
    reach = 18
    near = np.roll(match, (reach, reach), (0, 1))[:2 * reach + 1, :2 * reach + 1]
    dy, dx = np.unravel_index(near.argmax(), near.shape)
    return dy - reach, dx - reach, near.max() / (math.sqrt((a**2).sum() * (b**2).sum()) + 1e-6)


def merge(views, seen):
    """Garde, à chaque endroit, la meilleure vue qui ressemble à l'avis général."""
    size = views[0].shape[:2]
    large = min(size) > 55
    stack, mask = np.stack(views), np.stack(seen)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        common = np.nanmedian(np.where(mask[..., None], stack, np.nan), 0)
    gaps = np.where(mask, np.abs(stack - common).max(-1), 255)
    # Zone élargie autour de chaque obstacle, pour ne pas en garder le liseré.
    grow, soft = (13, 5) if large else (3, 1)
    gaps = ndimage.gaussian_filter(np.nan_to_num(gaps, nan=255), (0, 3, 3) if large else (0, 1, 1))
    gaps = ndimage.gaussian_filter(ndimage.maximum_filter(gaps, (1, grow, grow)), (0, soft, soft))
    choice, left = np.full(size, -1), mask.any(0)
    for limit in (34, 60, 400):
        for k in range(len(stack)):
            take = left & mask[k] & (gaps[k] < limit)
            choice[take] = k
            left &= ~take
    blend, total = np.zeros((*size, 3), np.float32), np.zeros((*size, 1), np.float32)
    for k in np.unique(choice[choice >= 0]):
        share = ndimage.gaussian_filter((choice == k).astype(np.float32), 4 if large else 1) * mask[k]
        blend += stack[k] * share[..., None]
        total += share[..., None]
    known = total[..., 0] > 1e-5
    # Là où les vues se contredisent, quelque chose cachait le mur.
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        unsure = (np.nanmedian(np.where(mask, gaps, np.nan), 0) > 26) & (mask.sum(0) > 1)
    return blend / np.maximum(total, 1e-6), known, unsure


def windows(colors, known):
    """Fenêtres : taches sombres, assez droites, de la taille d'une baie. Part vitrée et tirage au sort."""
    light = colors.mean(-1)
    side = max(3, round(2.6 / TEXEL / 4))
    small = light[::4, ::4]
    around = ndimage.gaussian_filter(ndimage.percentile_filter(small, 65, size=(side, side)), 2)
    grid = np.meshgrid(*(np.arange(n) / 4 for n in light.shape), indexing="ij")
    around = ndimage.map_coordinates(around, grid, order=1, mode="nearest")
    soft = ndimage.gaussian_filter(colors, (1.5, 1.5, 0))
    level = soft.mean(-1)
    # Une vitre est sombre, ou bleue du ciel qu'elle reflète.
    pane = (level < around * 0.78) | ((soft[..., 2] > soft[..., 0] * 1.03) & (level < around))
    dark = ndimage.binary_opening(pane, iterations=3) & known
    dark = ndimage.binary_closing(dark, iterations=5)
    marks, count = ndimage.label(dark)
    glass, dice = np.zeros(light.shape, np.float32), np.full(light.shape, 0.5, np.float32)
    for index, box in enumerate(ndimage.find_objects(marks), 1):
        spot = marks[box] == index
        tall, wide = (n * TEXEL for n in spot.shape)
        if 0.8 < tall < 5.5 and 0.45 < wide < 3.2 and tall > wide * 0.7 and spot.mean() > 0.5:
            glass[box] = 1
            dice[box] = (box[0].start * 7919 + box[1].start * 104729) % 251 / 250
    return ndimage.gaussian_filter(glass, 1.5), dice


def odd(colors, known):
    """Part du mur qui n'a la couleur ni de la pierre, ni du fer, ni du verre : arbres, tramways, stores."""
    smooth = ndimage.gaussian_filter(colors, (2, 2, 0))
    red, green, blue = smooth[..., 0], smooth[..., 1], smooth[..., 2]
    leaf = green - (red + blue) / 2 > 9
    vivid = (np.abs(red - blue) > 75) | (red - green > 32)
    return float((leaf | vivid)[known].mean())


def dress(job):
    """Photo redressée d'un mur, ou rien si aucune vue ne convient."""
    corners, normal, base, ground = job
    points = corners.reshape(-1, 3)
    across = np.array([-normal[1], normal[0], 0]) / math.hypot(*normal[:2])
    up = np.cross(normal, across)
    flat = np.column_stack([points @ across, points @ up])
    low = flat.min(0)
    width, height = np.maximum(2, np.ceil(np.ptp(flat, axis=0) / TEXEL)).astype(int)
    if width > 2300 or height > 1400:
        return None
    origin = normal * (points[0] @ normal) + across * low[0] + up * low[1]

    def grid(step):
        y, x = np.mgrid[0:height:step, 0:width:step]
        return origin + (x[..., None] + 0.5) * TEXEL * across + (height - y[..., None] - 0.5) * TEXEL * up

    coarse, ranked = grid(max(1, min(12, min(width, height) // 4))), []
    for index, view in enumerate(VIEWS):
        if (view["eye"] - origin) @ normal < 1:
            continue
        clear, facing, far = visible(view, coarse, normal)
        score = np.where(clear, np.maximum(facing - 0.12, 0) / np.maximum(far, 8) ** 1.2, 0).mean()
        if clear.mean() > 0.12 and score > 0:
            ranked.append((score, index))
    if not ranked:
        return None
    full, views, seen = grid(1), [], []
    for _, index in sorted(ranked, reverse=True)[:9]:
        clear, _, _ = visible(VIEWS[index], full, normal)
        if clear.sum() < 4:
            continue
        colors = look(VIEWS[index], full).astype(np.float32)
        burnt = colors.min(-1) > 246
        colors = relight(colors, clear)
        if views:
            both = seen[0] & clear
            if both.sum() > 200 and min(width, height) > 40:
                dy, dx, trust = slip(views[0].mean(-1), colors.mean(-1), both)
                if trust < 0.12:
                    continue
                colors, clear, burnt = (np.roll(a, (dy, dx), (0, 1)) for a in (colors, clear, burnt))
        views.append(colors)
        # Une zone brûlée par le soleil ne sert que si aucune autre vue ne la montre.
        seen.append(clear & ~burnt if (clear & burnt).mean() < 0.6 else clear)
    if not views:
        return None
    colors, known, unsure = merge(views, seen)
    if known.mean() < 0.8 or odd(colors, known) > ODD:
        return None
    colors = colors[tuple(ndimage.distance_transform_edt(~known, return_distances=False, return_indices=True))]
    glass, dice = windows(colors, known)
    # La moyenne de plusieurs vues et la lumière neutre ternissent : on rend contraste et couleur.
    gray = colors.mean(-1, keepdims=True)
    colors = (gray + (colors - gray) * 1.1 - STONE.mean()) * 1.25 + STONE.mean() + 12

    level = origin[2] + (height - np.arange(height) - 0.5) * TEXEL * up[2]
    glass[level < ground + 3.2] = 0  # portes : pleines, elles ne s'éclairent pas

    # Rez-de-chaussée encombré : on laisse voir celui que dessine la maquette.
    street, keep = (level > ground) & (level < base + STREET), np.ones((height, width), np.float32)
    if street.any() and abs(normal[2]) < 0.2 and base + STREET > ground + 1.5:
        if (unsure | ~known)[street].mean() > 0.30:
            keep[level < base + STREET] = 0
    place = np.column_stack([(flat[:, 0] - low[0]) / TEXEL, height - (flat[:, 1] - low[1]) / TEXEL])
    return np.clip(colors, 0, 255).astype(np.uint8), np.stack([glass, dice, keep], -1), place


# ---------- Fichiers ----------


def pack(dressed):
    """Range les murs dans de grandes images, du plus haut au plus bas."""
    pages, x, y, tall = [], 0, 0, 0
    for item in sorted(dressed, key=lambda d: -d["colors"].shape[0]):
        height, width = item["colors"].shape[:2]
        if pages and x + width + 8 > ATLAS:
            x, y, tall = 0, y + tall, 0
        if not pages or y + height + 8 > ATLAS:
            pages.append((np.zeros((ATLAS, ATLAS, 3), np.uint8), np.zeros((ATLAS, ATLAS, 3), np.float32), []))
            x = y = tall = 0
        colors, marks, items = pages[-1]
        # Bords prolongés : pas de liseré quand l'image est réduite.
        frame = ((4, 4), (4, 4), (0, 0))
        box = np.s_[y:y + height + 8, x:x + width + 8]
        colors[box], marks[box] = np.pad(item["colors"], frame, "edge"), np.pad(item["marks"], frame, "edge")
        item["place"] = (item["place"] + [x + 4, y + 4]) / ATLAS
        items.append(item)
        x, tall = x + width + 8, max(tall, height + 8)
    return pages


def write(pages, photos):
    offset = np.array([CENTRE[0] - WEST - COLUMNS * TILE / 2, 0, SOUTH + ROWS * TILE / 2 - CENTRE[1]])
    counts, parts = [], []
    for number, (colors, marks, items) in enumerate(pages):
        used = min(ATLAS, 256 * math.ceil((np.flatnonzero(colors.any((1, 2))).max() + 1) / 256))
        Image.fromarray(colors[:used]).save(OUT / f"facades-{number}.webp", quality=84, method=5)
        half = marks[:used].reshape(used // 2, 2, ATLAS // 2, 2, 3).mean((1, 3))
        Image.fromarray(np.round(half * 255).astype(np.uint8)).save(OUT / f"facades-{number}-nuit.webp", lossless=True)
        counts.append(0)
        for item in items:
            points, normal = item["corners"].reshape(-1, 3), item["normal"]
            corner = np.zeros(len(points), [("at", "<i2", 4), ("uv", "<u2", 2), ("side", "i1", 4)])
            at = np.column_stack([points[:, 0], points[:, 2], -points[:, 1], np.full(len(points), item["base"])])
            corner["at"] = np.round(at / UNIT)
            corner["uv"] = np.round(np.clip(item["place"] * [1, ATLAS / used], 0, 1) * 65535)
            corner["side"][:, :3] = np.round(127 * np.array([normal[0], normal[2], -normal[1]]))
            parts.append(corner)
            counts[-1] += len(points)
    (OUT / "facades.bin").write_bytes(np.concatenate(parts).tobytes())
    info = {"offset": offset.tolist(), "unit": UNIT, "pages": counts, "photos": len(photos),
            "days": sorted({p["time"][:10] for p in photos})}
    (OUT / "facades.json").write_text(json.dumps(info))
    return info


def main():
    STORE.mkdir(parents=True, exist_ok=True)
    soil = np.load(WORK / "sol.npy", mmap_mode="r")
    chosen = choose(catalogue(), soil)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda p: picture(p, "sd"), chosen))
    corners, owners, faces = walls(buildings())
    points = edge_points(corners)
    with Pool(8) as pool:
        placed = pool.map(orient, [(p, points) for p in chosen])
        good = [p for p in placed if p["gap"] < 0.8 and p["close"] > 0.45]
        print(f"{len(good)} photos calées sur {len(placed)}")
        depths = pool.map(distances, [(p, corners) for p in good], chunksize=1)

    limits = np.flatnonzero(np.r_[True, np.diff(owners) > 0, True])
    jobs, about = [], []
    for start, end in zip(limits[:-1], limits[1:]):
        face, shape = faces[owners[start]], corners[start:end]
        x, y = shape.reshape(-1, 3).mean(0)[:2]
        if math.hypot(x, y) > REACH or face["area"] < 0.08 or abs(face["normal"][2]) > 0.95:
            continue
        if replaced([shape.reshape(-1, 3)[:, :2] + CENTRE]):  # monument modélisé à la main
            continue
        ground = float(soil[round(y + CENTRE[1] - SOUTH), round(x + CENTRE[0] - WEST)])
        jobs.append((shape, face["normal"], face["base"], ground))
        about.append({**face, "corners": shape})
    # Images dépliées sur le disque le temps du calcul : 75 Mo chacune, partagées entre processus.
    with tempfile.TemporaryDirectory(dir=STORE) as folder:
        with ThreadPoolExecutor(3) as pool:
            list(pool.map(lambda p: np.save(f"{folder}/{p['id']}.npy", np.asarray(picture(p, "hd"))), good))
        with Pool(8, open_views, (list(zip(good, depths)), folder)) as pool:
            results = pool.map(dress, jobs, chunksize=24)
    dressed = [{**a, "colors": r[0], "marks": r[1], "place": r[2]} for a, r in zip(about, results) if r]
    info = write(pack(dressed), good)
    cut = sum(d["marks"][..., 2].min() == 0 for d in dressed)
    print(f"{len(dressed)} murs habillés, {cut} rez-de-chaussée dessinés, {info}")


if __name__ == "__main__":
    main()
