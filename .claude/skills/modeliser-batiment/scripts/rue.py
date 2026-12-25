"""Photos de rue libres (Panoramax) cadrées sur un point : rue.py ID EST NORD [HAUTEUR=12] [NOMBRE=6] [ANNÉE]
ANNÉE : seulement les photos prises depuis, utile quand un chantier a changé les lieux.
Écrit rue.png dans data/maquette/releves/ID. Viser une façade plutôt que le centre du bâtiment.
Les photos servent à lire étages, baies et couleurs ; elles ne sont jamais plaquées sur la maquette."""
import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import numpy as np
from PIL import Image, ImageDraw
from commun import RELEVES, lonlat, modele

name, E, N = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
height, wanted = float((sys.argv + ["12"] * 5)[4]), int(sys.argv[5]) if len(sys.argv) > 5 else 6
since = sys.argv[6] if len(sys.argv) > 6 else ""
folder, photos = RELEVES / name, RELEVES / "photos"
folder.mkdir(parents=True, exist_ok=True)
photos.mkdir(exist_ok=True)
lon, lat = lonlat(E, N)


def around(corner):
    west, south = lon - 0.0014 * corner[0], lat - 0.001 * corner[1]
    box = f"{west:.6f},{south:.6f},{west + 0.0014:.6f},{south + 0.001:.6f}"
    return json.loads(modele.fetch("https://panoramax.ign.fr/api/search", {"limit": 300, "bbox": box}))["features"]


with ThreadPoolExecutor(4) as pool:
    features = [f for part in pool.map(around, ((0, 0), (0, 1), (1, 0), (1, 1))) for f in part]
seen = {}
for f in features:
    facts = f["properties"]
    if facts.get("pers:interior_orientation", {}).get("field_of_view") != 360 or facts.get("view:azimuth") is None:
        continue
    x, y = modele.lambert(*f["geometry"]["coordinates"])
    away = math.hypot(E - x, N - y)
    if 8 < away < 130 and facts["datetime"][:4] >= since:
        seen[f["id"]] = (away, x, y, facts["view:azimuth"], facts["datetime"][:4], f["assets"].get("hd", f["assets"]["sd"])["href"], f["id"])
kept = []
for q in sorted(seen.values()):  # des angles variés, au plus près
    way = math.atan2(q[1] - E, q[2] - N)
    if all(abs(math.remainder(way - math.atan2(k[1] - E, k[2] - N), 2 * math.pi)) > 0.3 or abs(k[0] - q[0]) > 35 for k in kept):
        kept.append(q)
    if len(kept) == wanted:
        break
if not kept:
    sys.exit("Aucune photo de rue à moins de 130 m : façade à supposer, et à déclarer supposée.")


def view(q):
    away, x, y, azimuth, year, url, key = q
    cache = photos / f"{key}.jpg"
    if not cache.exists():
        cache.write_bytes(modele.fetch(url))
    image = np.asarray(Image.open(cache).convert("RGB"))
    high, wide = image.shape[:2]
    heading, tilt = math.atan2(E - x, N - y) - math.radians(azimuth), math.atan2(height / 2, away)
    W, H, t = 620, 460, math.tan(math.radians(42))
    u, v = np.meshgrid(np.linspace(-t, t, W), np.linspace(t * H / W, -t * H / W, H))
    front, up = math.cos(tilt) - v * math.sin(tilt), math.sin(tilt) + v * math.cos(tilt)
    turn, rise = np.arctan2(u, front) + heading, np.arctan2(up, np.hypot(u, front))
    out = Image.fromarray(image[np.clip(((0.5 - rise / math.pi) * high).astype(int), 0, high - 1),
                                ((turn / (2 * math.pi) + 0.5) % 1 * wide).astype(int) % wide])
    ImageDraw.Draw(out).text((6, 6), f"{year}, {away:.0f} m, depuis {x:.0f} {y:.0f}", fill="#f0f", font_size=16)
    return out


with ThreadPoolExecutor(4) as pool:
    views = list(pool.map(view, kept))
sheet = Image.new("RGB", (1240, 464 * ((len(views) + 1) // 2)))
for i, image in enumerate(views):
    sheet.paste(image, (i % 2 * 622, i // 2 * 464))
sheet.save(folder / "rue.png")
print(len(views), "vues ->", folder / "rue.png")
