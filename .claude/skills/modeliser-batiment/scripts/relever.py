"""Relevé IGN d'un lieu : relever.py ID EST NORD [RAYON=70] [--turn DEGRÉS]
Écrit dans data/maquette/releves/ID : fiche.txt (contours locaux et altitudes), plan.png (contours
numérotés et axes sur la photo), planche.png (hauteurs | relief ombré | photo), mns.npy et mnt.npy
(dessus et sol, première ligne au NORD).

Coupe dans un relevé existant : relever.py ID --coupe u:V:DE:À:PAS   (ou v:U:DE:À:PAS)
Affiche position:sol/dessus le long d'un axe local ; c'est ainsi qu'on lit pentes, faîtes et porches."""
import argparse
import io
import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import numpy as np
from PIL import Image, ImageDraw
from commun import PAGE, RELEVES, fiche, modele, quartier

ask = argparse.ArgumentParser()
ask.add_argument("id")
ask.add_argument("lieu", nargs="*", type=float)
ask.add_argument("--turn", type=float)
ask.add_argument("--coupe", nargs="+")
args = ask.parse_args()
folder = RELEVES / args.id


def section(spec):
    axis, fixed, start, end, step = spec.split(":")
    fixed, start, end, step = map(float, (fixed, start, end, step))
    _, turn, _, _ = fiche(args.id)
    top, ground = np.load(folder / "mns.npy"), np.load(folder / "mnt.npy")
    radius, size = float((folder / "rayon").read_text()), len(top)
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    out = []
    for at in np.arange(start, end + 0.01, step):
        u, v = (at, fixed) if axis == "u" else (fixed, at)
        x, y = u * c - v * s, u * s + v * c
        row, column = int((radius - y) / (2 * radius) * size), int((x + radius) / (2 * radius) * size)
        if 0 <= row < size and 0 <= column < size:
            out.append(f"{at:g}:{ground[row, column]:.1f}/{top[row, column]:.1f}")
    print(f"le long de {axis}, l'autre axe à {fixed:g} :", " ".join(out))


if args.coupe:
    for spec in args.coupe:
        section(spec)
    sys.exit()

X, Y, R = (*args.lieu, 70)[:3]
box = (X - R, Y - R, X + R, Y + R)
size = min(4000, int(2 * R / 0.25))
folder.mkdir(parents=True, exist_ok=True)


def grid(layer):
    data = modele.wms(modele.LIDAR.format(layer), box, (size, size), "image/x-bil;bits=32")
    values = np.frombuffer(data, "<f4").reshape(size, size)
    np.save(folder / f"{layer.lower()}.npy", values)
    return values


def photo():
    side = min(4000, int(20 * R))
    return Image.open(io.BytesIO(modele.wms(modele.PHOTO, box, (side, side), "image/jpeg"))).convert("RGB")


def outlines():
    return json.loads(modele.fetch(modele.WFS_URL, {
        "SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature", "TYPENAMES": "BDTOPO_V3:batiment",
        "SRSNAME": "EPSG:2154", "OUTPUTFORMAT": "application/json", "BBOX": ",".join(map(str, box)) + ",EPSG:2154",
    }))["features"]


with ThreadPoolExecutor(4) as pool:
    jobs = pool.submit(grid, "MNS"), pool.submit(grid, "MNT"), pool.submit(photo), pool.submit(outlines)
    top, ground, picture, features = (job.result() for job in jobs)
(folder / "rayon").write_text(str(R))


def simplify(ring, error):
    """Retire les points presque alignés."""
    ring = [p for i, p in enumerate(ring) if math.dist(p, ring[i - 1]) > 0.3]
    while len(ring) > 4:
        gaps = [abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / max(math.dist(a, b), 0.01)
                for a, p, b in zip(ring[-1:] + ring[:-1], ring, ring[1:] + ring[:1])]
        least = int(np.argmin(gaps))
        if gaps[least] > error:
            break
        ring.pop(least)
    return ring


found = []
for feature in features:
    geometry = feature["geometry"]
    for polygon in geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]:
        ring = [tuple(p[:2]) for p in polygon[0][:-1]]
        around = list(zip(ring, ring[1:] + ring[:1]))
        area = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in around)) / 2
        inside = sum((a[1] > Y) != (b[1] > Y) and X < (b[0] - a[0]) * (Y - a[1]) / (b[1] - a[1]) + a[0] for a, b in around) % 2
        if area >= 15:
            found.append((0 if inside else min(math.dist(p, (X, Y)) for p in ring), area, ring, feature["properties"]))
found.sort(key=lambda b: b[0])

turn = args.turn
if turn is None:  # axe u le long du plus grand côté du bâtiment visé
    turn = 0.0
    if found:
        near = [b for b in found if b[0] < max(25, R * 0.35)] or found[:1]
        ring = max(near, key=lambda b: b[1] / (5 + b[0]))[2]
        a, b = max(zip(ring, ring[1:] + ring[:1]), key=lambda e: math.dist(*e))
        turn = round((math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])) + 45) % 90 - 45, 1)
X0, Y0 = round(X), round(Y)
c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
local = lambda p: [round((p[0] - X0) * c + (p[1] - Y0) * s, 1), round((p[1] - Y0) * c - (p[0] - X0) * s, 1)]

lines = [
    f"{args.id} : place [{X0}, {Y0}], turn {turn} ; sol {ground[size // 2, size // 2]:.1f} ; quartier {quartier(X, Y)}",
    "Contours en [u,v] ; toit : 10, 50, 90 et 99 % des altitudes, faux si le LiDAR est plus ancien que le bâtiment",
]
plan = picture.resize((1000, 1000))
pen, k = ImageDraw.Draw(plan), 500 / R
pixel = lambda p: ((p[0] - X) * k + 500, (Y - p[1]) * k + 500)
for rank, (away, area, ring, facts) in enumerate(found[:20]):
    mask = Image.new("1", (size, size))
    ImageDraw.Draw(mask).polygon([((x - X + R) * size / (2 * R), (Y + R - y) * size / (2 * R)) for x, y in ring], fill=1)
    mask = np.asarray(mask)
    if mask.sum() < 20:
        continue
    roof, foot = np.percentile(top[mask], [10, 50, 90, 99]), np.percentile(ground[mask], [2, 98])
    shape = json.dumps([local(p) for p in simplify(ring, 0.6 if len(ring) < 40 else 1)]).replace(" ", "")
    lines.append(f"#{rank} à {away:.0f} m, {area:.0f} m2 ; sol {foot[0]:.1f}/{foot[1]:.1f} ; toit {'/'.join(f'{v:.1f}' for v in roof)}"
                 f" ; {facts.get('nature')} {(facts.get('date_d_apparition') or '')[:10]} ; plan {shape}")
    pen.line([pixel(p) for p in (*ring, ring[0])], fill="#f0f", width=2)
    pen.text(pixel(np.mean(ring, 0)), f"#{rank}", fill="#ff0", font_size=20)
for stop in json.loads((PAGE / "stations.json").read_text()):
    edge = stop["inner"] + stop["outer"][::-1]
    if min(math.dist(p, (X, Y)) for p in edge) < R:
        us, vs = zip(*map(local, edge))
        lines.append(f"QUAI {stop['name']} : u {min(us)} à {max(us)}, v {min(vs)} à {max(vs)} ; aucun mur plein ne doit le couvrir")
        pen.polygon([pixel(p) for p in edge], outline="#0ff")
centre = pixel((X0, Y0))
for name, way, color in (("u", (c, -s), "#f00"), ("v", (-s, -c), "#0f0")):
    pen.line([centre, (centre[0] + 90 * way[0], centre[1] + 90 * way[1])], fill=color, width=4)
    pen.text((centre[0] + 98 * way[0], centre[1] + 98 * way[1]), name, fill=color, font_size=22)
plan.save(folder / "plan.png")
(folder / "fiche.txt").write_text("\n".join(lines) + "\n")

high = np.clip(top - ground, 0, None)
slope = np.gradient(top, 2 * R / size)
sheet = Image.new("RGB", (2400, 800))
gray = lambda v: Image.fromarray(np.clip(v, 0, 255).astype("uint8")).convert("RGB").resize((800, 800))
sheet.paste(gray(high / max(np.percentile(high, 99.7), 1) * 255), (0, 0))
sheet.paste(gray(150 + 60 * (slope[0] - slope[1])), (800, 0))
sheet.paste(picture.resize((800, 800)), (1600, 0))
sheet.save(folder / "planche.png")
print("\n".join(line[:900] for line in lines[:12]))
print("->", folder)
