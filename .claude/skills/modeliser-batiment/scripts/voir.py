"""Photographie un lieu dans Chrome (Windows, depuis WSL) et assemble une planche.
Module seul, avant toute reconstruction :  voir.py module ID [--vues 200:25:120 20:25:120 …] [--nuit]
   vue = cap:hauteur:distance[:u:v] ; cap 0 = on regarde vers +v, 90 vers +u ; u:v = point visé.
Dans l'application, après reconstruction : voir.py appli ID [ID …] [--heure 15] [--serveur http://127.0.0.1:8500]"""
import argparse
import fcntl
import functools
import http.server
import json
import math
import shutil
import subprocess
import sys
import tempfile
import threading
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from PIL import Image, ImageDraw
from commun import RELEVES, ROOT, fiche, modele

HERE = Path(__file__).resolve().parent
ask = argparse.ArgumentParser()
ask.add_argument("mode", choices=["module", "appli"])
ask.add_argument("ids", nargs="+")
ask.add_argument("--vues", nargs="+", default=["20:25:130", "110:25:130", "200:25:130", "290:25:130"])
ask.add_argument("--nuit", action="store_true")
ask.add_argument("--heure", default="15")
ask.add_argument("--serveur", default="http://127.0.0.1:8500")
args = ask.parse_args()
out = RELEVES / args.ids[0]
out.mkdir(parents=True, exist_ok=True)


class Files(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        return str(HERE / "voir.html") if path.startswith("/maquette/_voir.html") else super().translate_path(path)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *_):
        pass


steps, labels = ["size 1200 800" if args.mode == "module" else "size 1200 760"], []
if args.mode == "module":
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Files, directory=str(ROOT / "web")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    ground = fiche(args.ids[0])[2]
    for view in args.vues:
        heading, rise, away, *aim = map(float, view.split(":"))
        u, v = aim or (0, 0)
        a, e = math.radians(heading), math.radians(rise)
        flat = away * math.cos(e)
        query = urllib.parse.urlencode({
            "m": f"{args.ids[0]}.js", "sol": ground, "nuit": int(args.nuit), "ombre": max(90, away * 0.7),
            "vers": f"{u},{ground + 6},{-v}",
            "de": f"{u - math.sin(a) * flat},{ground + 6 + away * math.sin(e)},{-v + math.cos(a) * flat}",
        }, safe=",")
        steps += [f"go http://127.0.0.1:{server.server_port}/maquette/_voir.html?{query}", "wait 2500", "eval window.info", f"shot _vue{len(labels)}"]
        labels.append(view)
else:
    names = {m["id"]: m["name"] for m in json.loads(modele.MONUMENTS.read_text())}
    for key in args.ids:
        query = urllib.parse.urlencode({"vue": names[key], "h": 23 if args.nuit else args.heure, "jour": "06-20"})
        steps += [f"go {args.serveur}/maquette/?{query}", f"wait {12000 if len(labels) == 0 else 9000}", f"shot _vue{len(labels)}"]
        labels.append(names[key])

windows = lambda path: subprocess.run(["wslpath", "-w", str(path)], capture_output=True, text=True, check=True).stdout.strip()
work = Path(tempfile.mkdtemp(prefix=".vues", dir=out))  # propre à cet appel
plan = work / "etapes.txt"
plan.write_text("\n".join(steps) + "\n")
turn = open(RELEVES / ".chrome", "w")
fcntl.flock(turn, fcntl.LOCK_EX)  # un seul Chrome à la fois : le profil est partagé
run = subprocess.run(
    ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", windows(HERE / "chrome.ps1"), "-Steps", windows(plan), "-Out", windows(work)],
    cwd="/mnt/c", capture_output=True, timeout=40 + 13 * len(labels))
fcntl.flock(turn, fcntl.LOCK_UN)
said = [line for line in run.stdout.decode("utf-8", "replace").splitlines() if line.startswith(("EVAL", "ERREUR", "LOG"))]
print("\n".join(dict.fromkeys(said)))
columns = 1 if len(labels) == 1 else 2
sheet = Image.new("RGB", (900 * columns, 600 * math.ceil(len(labels) / columns)))
for i, label in enumerate(labels):
    shot = work / f"_vue{i}.png"
    if not shot.exists():
        print("Capture absente :", label, run.stderr.decode("utf-8", "replace")[-300:])
        continue
    with Image.open(shot) as image:
        image = image.convert("RGB")
        image.thumbnail((900, 600))
        sheet.paste(image, (i % columns * 900, i // columns * 600))
    ImageDraw.Draw(sheet).text((i % columns * 900 + 380, i // columns * 600 + 6), label, fill="red", font_size=20)
shutil.rmtree(work)
target = out / f"{args.mode}{'-nuit' if args.nuit else ''}.png"
sheet.save(target)
print("->", target)
