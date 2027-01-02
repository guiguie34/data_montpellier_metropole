"""Pages des arrêts et des lignes : du texte lisible sans carte ni JavaScript, aussi par un moteur de recherche."""

import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date
from html import escape
from statistics import median
from urllib.parse import quote_plus

from .punctuality import legs

SITE = "https://tramontpel.fr"
DAYS = ("lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche")
MONTHS = (
    "janvier", "février", "mars", "avril", "mai", "juin",
    "juillet", "août", "septembre", "octobre", "novembre", "décembre",
)  # fmt: skip
DAYTIME = (10 * 60, 19 * 60)  # fréquence et temps de trajet en journée, hors premiers et derniers trams
MAIN_SHARE = 0.1  # un terminus plus rare (retour au dépôt) n'est pas cité dans le nom d'une direction
ON_TIME_S = (-60, 180)  # à l'heure : d'une minute d'avance à trois minutes de retard
MIN_MEASURES = 30


@dataclass(frozen=True)
class Site:
    """Tout ce que les pages racontent d'un jour de service, prêt à être mis en forme."""

    day: date
    lines: dict[str, dict]  # ligne du réseau, par son id
    stops: dict[str, dict]  # arrêt du réseau, par son nom dans l'adresse
    line_slugs: dict[str, str]  # {nom dans l'adresse: id}
    schedule: dict[str, list]  # départs du jour, par arrêt
    journeys: dict[str, list]  # {ligne: [(arrêts, [minutes de passage])]}


def slug(name: str) -> str:
    """« Place de l'Europe » donne « place-de-l-europe »."""
    plain = unicodedata.normalize("NFKD", name.replace("œ", "oe").replace("Œ", "Oe"))
    plain = "".join(c for c in plain if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")


def build_site(network: dict, timetable: dict, schedule: dict) -> Site:
    """Rassemble réseau et horaires du jour ; trams et Bustram passent avant les bus."""
    lines = {line["id"]: line for line in sorted(network["lines"], key=is_bus)}
    rank = {line_id: i for i, line_id in enumerate(lines)}
    entries = [
        {"id": s["id"], "name": s["name"], "lines": sorted((i for i in s["lines"] if i in lines), key=rank.get)}
        for s in network["stops"]
    ]
    stops = {}
    # Deux arrêts de même nom : celui du tram garde l'adresse simple, l'autre y ajoute son numéro.
    for entry in sorted(entries, key=lambda e: min((rank[i] for i in e["lines"]), default=len(rank))):
        key = slug(entry["name"])
        if entry["lines"]:
            stops[f"{key}-{slug(entry['id'])}" if key in stops else key] = entry
    ids = station_ids(entries, timetable["stations"])

    runs = defaultdict(list)
    for pattern, start, *gaps in timetable["trips"]:
        times = [start]
        for gap in gaps:
            times.append(times[-1] + gap)
        runs[pattern].append(times)
    journeys = defaultdict(list)
    for index, pattern in enumerate(timetable["patterns"]):
        called = [ids[i] for i in pattern["stops"]]
        if pattern["line"] in lines and None not in called and len(called) > 1 and runs[index]:
            journeys[pattern["line"]].append((called, runs[index]))
    buses = {i: journeys[i] for i, line in lines.items() if is_bus(line) and i in journeys}
    departures = bus_departures(buses)
    served = {**schedule["stations"]}
    for stop_id, series in departures.items():
        served[stop_id] = served.get(stop_id, []) + series
    return Site(
        day=date.fromisoformat(schedule["date"]),
        lines=lines,
        stops=stops,
        line_slugs={slug(line["name"]): i for i, line in lines.items()},
        schedule=served,
        journeys=dict(journeys),
    )


def is_bus(line: dict) -> bool:
    return line["mode"] != "tram"


def station_ids(entries: list[dict], stations: list[dict]) -> list[str | None]:
    """Arrêt du réseau pour chaque arrêt des horaires : même rang, sinon même nom si les deux documents diffèrent."""
    if [e["name"] for e in entries] == [s["name"] for s in stations]:
        return [e["id"] if e["lines"] else None for e in entries]
    by_name = {e["name"]: e["id"] for e in entries if e["lines"]}
    return [by_name.get(s["name"]) for s in stations]


def bus_departures(journeys: dict[str, list]) -> dict[str, list]:
    """Départs des bus par arrêt, dans la même forme que `tram_schedule`, qui ne connaît que les trams."""
    found = defaultdict(lambda: defaultdict(dict))
    for line_id, courses in journeys.items():
        for stops, runs in courses:
            for i, following, terminus in legs(stops):
                for run in runs:
                    found[stops[i]][line_id, following].setdefault(run[i], terminus)
    return {
        stop_id: [[line_id, after, [[m, d[m]] for m in sorted(d)], None] for (line_id, after), d in series.items()]
        for stop_id, series in found.items()
    }


def addresses(site: Site) -> list[str]:
    """Adresses de toutes les pages, pour le plan du site."""
    return [f"{SITE}/ligne/{s}/" for s in site.line_slugs] + [f"{SITE}/arret/{s}/" for s in sorted(site.stops)]


def add_to_sitemap(sitemap: str, urls: list[str]) -> str:
    entries = "".join(f"  <url><loc>{escape(url)}</loc></url>\n" for url in urls)
    return sitemap.replace("</urlset>", entries + "</urlset>")


# ---------- Mise en forme ----------


def clock(minute: int) -> str:
    return f"{minute // 60 % 24:02d}:{minute % 60:02d}"


def spoken(day: date, weekday: bool = True) -> str:
    number = "1er" if day.day == 1 else str(day.day)
    text = f"{number} {MONTHS[day.month - 1]}"
    return f"{DAYS[day.weekday()]} {text}" if weekday else f"{text} {day.year}"


def enumeration(items: list[str], word: str = "et") -> str:
    return items[0] if len(items) == 1 else f"{', '.join(items[:-1])} {word} {items[-1]}"


def count(number: int, one: str, many: str) -> str:
    return f"{number} {one if number < 2 else many}"


def badge(line: dict, link: bool = False) -> str:
    style = f"background:{escape(line['color'])};color:{escape(line['textColor'])}"
    name = escape(line["name"])
    if link:
        return f'<a class="badge" style="{style}" href="/ligne/{slug(line["name"])}/" aria-label="Ligne {name}">{name}</a>'
    return f'<span class="badge" style="{style}">{name}</span>'


def vehicle(line: dict) -> str:
    return "bus" if is_bus(line) else "Bustram" if line.get("vehicle") == "bustram" else "tram"


def by_vehicle(lines: list[dict]) -> dict[str, list[str]]:
    """Noms des lignes par véhicule : {"tram": ["1", "4"], "bus": ["11"]}."""
    out = defaultdict(list)
    for line in lines:
        out[vehicle(line)].append(line["name"])
    return out


def capital(text: str) -> str:
    return text[0].upper() + text[1:]


def names(site: Site) -> dict[str, tuple[str, str]]:
    return {stop["id"]: (stop["name"], key) for key, stop in site.stops.items()}


def main_termini(termini: Counter, known: dict, word: str = "ou") -> str:
    total = sum(termini.values())
    kept = [known[i][0] for i, n in termini.most_common() if n >= total * MAIN_SHARE and i in known]
    return enumeration(kept, word) if kept else "autre destination"


def document(title: str, heading: str, description: str, path: str, body: str, script: str = "") -> str:
    """Squelette commun ; `body` est déjà du HTML, le reste est échappé ici."""
    title, heading, description = escape(title), escape(heading), escape(description)
    return f"""<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>{title} | Tramontpel</title>
  <meta name="description" content="{description}">
  <link rel="canonical" href="{SITE}{path}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Tramontpel">
  <meta property="og:locale" content="fr_FR">
  <meta property="og:url" content="{SITE}{path}">
  <meta property="og:title" content="{title}">
  <meta property="og:description" content="{description}">
  <meta property="og:image" content="{SITE}/icons/partage.jpg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Le logo Tramontpel devant le centre de Montpellier en 3D, la nuit">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="/icons/icon-192.png" sizes="192x192">
  <link rel="icon" href="/icons/onglet.svg" type="image/svg+xml" sizes="any">
  <link rel="stylesheet" href="/views.css">
  <link rel="stylesheet" href="/mentions-legales/mentions.css">
  <link rel="stylesheet" href="/horaires/horaires.css">{script}
</head>
<body>
  <nav class="views" aria-label="Vues">
    <a href="/">En direct</a>
    <a href="/relief/">Relief</a>
    <a href="/elastique/">Élastique</a>
    <a href="/ponctualite/">Ponctualité</a>
    <a href="/maquette/">Maquette</a>
  </nav>
  <main>
    <h1>{heading}</h1>
{body}
    <p class="note">Horaires publiés par la TaM. Tramontpel est un site indépendant : <a href="/a-propos/">à propos</a>.</p>
  </main>
</body>
</html>
"""


# ---------- Page d'un arrêt ----------


def stop_page(site: Site, key: str, punctuality: dict | None = None) -> str:
    stop = site.stops[key]
    known = names(site)
    lines = [site.lines[i] for i in stop["lines"]]
    kinds = by_vehicle(lines)
    served = ", ".join(f"{k} ligne{'s' if len(n) > 1 else ''} {enumeration(n)}" for k, n in kinds.items())
    series = site.schedule.get(stop["id"], [])
    planned = [minute for _, _, departures, _ in series for minute, _ in departures]
    day = spoken(site.day)
    if planned:
        intro = (
            f"{count(len(planned), 'départ prévu', 'départs prévus')} ce {day}, "
            f"de {clock(min(planned))} à {clock(max(planned))}."
        )
    else:
        intro = f"Aucun départ prévu ce {day}."
    query = escape(quote_plus(stop["name"]))
    body = [
        f'    <p class="lines">{"".join(badge(line, link=True) for line in lines)}</p>',
        f"    <p>{intro}</p>",
        f'    <p class="actions"><a class="main" href="/?arret={query}">Voir en direct sur la carte</a>'
        f'<a href="/elastique/?de={query}">Où aller depuis cet arrêt</a></p>',
        "    <noscript><style>.live { display: none; }</style></noscript>",
        f'    <section class="live" data-stop="{escape(stop["id"])}"><h2>Prochains passages</h2>'
        '<div id="departures"><p class="note">Chargement…</p></div></section>',
    ]
    if planned:
        body += [_first_and_last(site, series, known, day), _by_hour(planned)]
    on_time = _on_time(site, stop, punctuality)
    body.append(on_time)
    return document(
        f"Arrêt {stop['name']} : horaires {enumeration([f'du {k}' for k in kinds])}, prochains passages",
        f"Arrêt {stop['name']}",
        f"{capital(served)} à l’arrêt {stop['name']}, à Montpellier et alentour : prochains passages en direct, "
        f"premier et dernier départ du jour, fréquence{' et ponctualité mesurée' if on_time else ''}.",
        f"/arret/{key}/",
        "\n".join(filter(None, body)),
        '\n  <script type="module" src="/horaires/horaires.js"></script>',
    )


def _first_and_last(site: Site, series: list, known: dict, day: str) -> str:
    groups = defaultdict(list)  # deux quais ou deux rues pour un même terminus : une seule direction
    for line_id, _, departures, way in series:
        if line_id in site.lines and departures:
            groups[line_id, main_termini(Counter(t for _, t in departures), known), way] += [m for m, _ in departures]
    rows = []
    for (line_id, name, way), minutes in groups.items():
        often = sum(DAYTIME[0] <= m < DAYTIME[1] for m in minutes)
        every = f"{round((DAYTIME[1] - DAYTIME[0]) / often)} min" if often > 1 else "–"
        rows.append(
            f"<tr><td>{badge(site.lines[line_id])}</td><td>{escape(name)}{f' (sens {way})' if way else ''}</td>"
            f"<td>{clock(min(minutes))}</td><td>{clock(max(minutes))}</td><td>{every}</td></tr>"
        )
    return (
        f"    <h2>Premier et dernier départ, ce {day}</h2>\n"
        '    <div class="wide"><table><thead><tr><th>Ligne</th><th>Direction</th><th>Premier</th><th>Dernier</th>'
        f"<th>Fréquence<small>10 h à 19 h</small></th></tr></thead><tbody>{''.join(rows)}</tbody></table></div>"
    )


def _by_hour(planned: list[int]) -> str:
    hours = Counter(m // 60 for m in planned)
    top = max(hours.values())
    busiest = min(h for h, n in hours.items() if n == top)
    bars = "".join(
        f'<i style="height:{hours[h] / top * 100:.0f}%" title="{h % 24} h : {count(hours[h], "départ", "départs")}">'
        f"{f'<b>{h % 24} h</b>' if h % 3 == 0 else ''}</i>"
        for h in range(min(hours), max(hours) + 1)
    )
    text = f"Jusqu’à {count(top, 'départ', 'départs')} par heure, vers {busiest % 24} h, toutes directions confondues."
    return f'    <h2>Départs par heure</h2>\n    <p>{text}</p>\n    <div class="hours" aria-hidden="true">{bars}</div>'


def _on_time(site: Site, stop: dict, punctuality: dict | None) -> str:
    """Ponctualité mesurée ici, tous types de jour réunis ; rien tant que les mesures sont trop rares."""
    delays = defaultdict(list)
    for series in (punctuality or {}).get("types", {}).values():
        for entry in series:
            for departure in entry["departures"]:
                if len(departure) > 6:
                    delays[entry["line"]] += departure[6]
    rows = []
    for line_id in stop["lines"]:
        measured = delays[line_id]
        if len(measured) < MIN_MEASURES:
            continue
        share = round(100 * sum(ON_TIME_S[0] <= d < ON_TIME_S[1] for d in measured) / len(measured))
        rows.append(
            f'<li>{badge(site.lines[line_id])}<span class="gauge" aria-hidden="true"><i style="width:{share}%"></i></span>'
            f"<b>{share} %</b><small>{usual_delay(median(measured))}</small></li>"
        )
    if not rows:
        return ""
    first, last = (date.fromisoformat(punctuality["dates"][i]) for i in (0, -1))
    when = f"du {spoken(first, False)} au {spoken(last, False)}"
    return (
        f'    <h2>Ponctualité à cet arrêt</h2>\n    <ul class="on-time">{"".join(rows)}</ul>\n'
        '    <p class="note">Part des passages entre une minute d’avance et trois minutes de retard, et écart habituel. '
        f'Mesurés {when}. <a href="/ponctualite/?arret={escape(quote_plus(stop["name"]))}">Voir le détail par horaire</a></p>'
    )


def usual_delay(seconds: float) -> str:
    minutes, rest = divmod(abs(round(seconds)), 60)
    if abs(seconds) < 30:
        return "à l’heure d’habitude"
    text = " ".join(filter(None, (f"{minutes} min" if minutes else "", f"{rest} s" if rest else "")))
    return f"{text} {'de retard' if seconds > 0 else 'd’avance'} d’habitude"


# ---------- Page d'une ligne ----------


def line_page(site: Site, key: str) -> str:
    line = site.lines[site.line_slugs[key]]
    known = names(site)
    journeys = sorted(site.journeys.get(line["id"], []), key=lambda j: (-len(j[1]), -len(j[0]), j[0]))
    day = spoken(site.day)
    title = f"{capital(vehicle(line))} ligne {line['name']}"
    actions = (
        f'    <p class="actions"><a class="main" href="/?ligne={escape(quote_plus(line["name"]))}">'
        f"Suivre la ligne {escape(line['name'])} en direct</a></p>"
    )
    if not journeys:
        body = [f"    <p>{escape(line['longName'])} : aucun départ prévu ce {day}.</p>", actions]
        served = [s for s in site.stops.values() if line["id"] in s["lines"]]
        items = "".join(_stop_item(site, line, s["id"], known) for s in sorted(served, key=lambda s: s["name"]))
        body.append(f"    <h2>Arrêts</h2>\n    <ol {_line_color(line)}>{items}</ol>")
    else:
        # Le trajet le plus complet décrit la ligne, sauf s'il est rare ; les autres y ajoutent leurs branches.
        usual = [j for j in journeys if len(j[1]) >= len(journeys[0][1]) * MAIN_SHARE]
        main = max(usual, key=lambda j: (len(set(j[0])), len(j[1])))
        stops, runs = main
        minutes = typical_minutes(runs)
        loop = stops[0] == stops[-1]
        where = f"En boucle depuis {known[stops[0]][0]}" if loop else f"Entre {known[stops[0]][0]} et {known[stops[-1]][0]}"
        total = len({s for j, _ in journeys for s in j})
        intro = (
            f"{where}, environ {minutes[-1]} minutes {'le tour complet' if loop else 'de bout en bout'}. "
            f"{total} arrêts desservis ce {day}."
        )
        body = [f"    <p>{escape(intro)}</p>", actions, _directions(site, line, journeys, main, known, day)]
        for part, part_minutes, forward in parts(journeys, main):
            first, last = known[part[0]][0], known[part[-1]][0]
            if part == stops:
                heading = "Arrêts et temps de trajet"
            elif part[0] in stops and part[-1] in stops:
                heading = f"{'Variante' if forward else 'Dans l’autre sens'}, entre {first} et {last}"
            else:
                heading = f"Autre branche, {f'depuis {first}' if part[-1] in stops else f'vers {last}'}"
            items = "".join(
                _stop_item(site, line, s, known, m - part_minutes[0]) for s, m in zip(part, part_minutes)
            )
            body.append(f"    <h2>{escape(heading)}</h2>\n    <ol {_line_color(line)}>{items}</ol>")
        body.append('    <p class="note">Temps de trajet prévus en journée, depuis le premier arrêt de chaque liste.</p>')
    others = "".join(badge(other, link=True) for other in site.lines.values() if other is not line)
    body.append(f'    <h2>Les autres lignes</h2>\n    <p class="lines">{others}</p>')
    return document(
        f"{title} de Montpellier : arrêts, horaires et temps de trajet",
        f"{title} de Montpellier",
        f"{title} de Montpellier ({line['longName']}) : liste des arrêts, correspondances, temps de trajet, premier et "
        "dernier départ du jour, et position des véhicules en direct.",
        f"/ligne/{key}/",
        "\n".join(body),
    )


def _line_color(line: dict) -> str:
    return f'class="stops" style="--line:{escape(line["color"])}"'


def _stop_item(site: Site, line: dict, stop_id: str, known: dict, minute: int | None = None) -> str:
    name, key = known[stop_id]
    changes = "".join(badge(site.lines[i], link=True) for i in site.stops[key]["lines"] if i != line["id"])
    when = f"<em>{minute} min</em>" if minute is not None else ""
    return f'<li><a href="/arret/{key}/">{escape(name)}</a><span>{changes}</span>{when}</li>'


def typical_minutes(runs: list[list[int]]) -> list[int]:
    """Temps médian depuis le départ, en journée si possible."""
    day = [r for r in runs if DAYTIME[0] <= r[0] < DAYTIME[1]] or runs
    return [round(median(r[i] - r[0] for r in day)) for i in range(len(day[0]))]


def _forward(stops: list[str], main: list[str]) -> bool:
    """La course suit-elle le trajet principal, ou le remonte-t-elle ?"""
    ahead, pairs = set(zip(main, main[1:])), list(zip(stops, stops[1:]))
    same, back = sum(p in ahead for p in pairs), sum(p[::-1] in ahead for p in pairs)
    if same != back:
        return same > back
    rank = {s: i for i, s in reversed(list(enumerate(main)))}  # aucun tronçon commun : l'ordre des arrêts tranche
    places = [rank[s] for s in stops if s in rank]
    return places == sorted(places)


def parts(journeys: list, main: tuple) -> list[tuple[list[str], list[int], bool]]:
    """Trajet principal, puis ce que les autres itinéraires desservent en plus, entre deux arrêts déjà cités."""
    out = [(main[0], typical_minutes(main[1]), True)]
    seen = set(main[0])
    ordered = sorted(((_forward(stops, main[0]), stops, runs) for stops, runs in journeys), key=lambda j: not j[0])
    for forward, stops, runs in ordered:
        fresh = [i for i, s in enumerate(stops) if s not in seen]
        if not fresh:
            continue
        minutes = typical_minutes(runs)
        while fresh:  # un même itinéraire peut s'écarter en plusieurs endroits
            size = next((n for n, i in enumerate(fresh) if i != fresh[0] + n), len(fresh))
            first, last = max(fresh[0] - 1, 0), min(fresh[size - 1] + 1, len(stops) - 1)
            out.append((stops[first : last + 1], minutes[first : last + 1], forward))
            fresh = fresh[size:]
        seen.update(stops)
    return out


def _directions(site: Site, line: dict, journeys: list, main: tuple, known: dict, day: str) -> str:
    """Un sens par ligne du tableau : celui du trajet principal, puis l'autre."""
    groups = defaultdict(list)
    for stops, runs in journeys:
        groups[_forward(stops, main[0])].append((stops, runs))
    rows = []
    for forward in (True, False):
        if not groups[forward]:
            continue
        starts = [(r[0], stops[0]) for stops, runs in groups[forward] for r in runs]
        termini = Counter()
        for stops, runs in groups[forward]:
            termini[stops[-1]] += len(runs)
        way = _way(site, line["id"], groups[forward][0][0])
        cells = "".join(f"<td>{clock(m)}<small>{escape(known[s][0])}</small></td>" for m, s in (min(starts), max(starts)))
        rows.append(
            f"<tr><td>Vers {escape(main_termini(termini, known))}{f' (sens {way})' if way else ''}</td>{cells}"
            f"<td>{len(starts)}</td></tr>"
        )
    return (
        f"    <h2>Horaires, ce {day}</h2>\n"
        '    <div class="wide"><table><thead><tr><th>Sens</th><th>Premier départ</th><th>Dernier départ</th>'
        f"<th>Départs</th></tr></thead><tbody>{''.join(rows)}</tbody></table></div>"
    )


def _way(site: Site, line_id: str, stops: list[str]) -> str | None:
    """Sens A ou B d'une ligne en boucle, lu dans les départs de l'un de ses arrêts."""
    following = dict(zip(stops, stops[1:]))
    for stop_id, after in following.items():
        for line, next_stop, _, way in site.schedule.get(stop_id, []):
            if line == line_id and next_stop == after:
                return way
    return None


def missing_page() -> str:
    page = document(
        "Page introuvable",
        "Cette page n’existe pas",
        "Cet arrêt ou cette ligne n’existe pas ou plus.",
        "/",
        '    <p>L’arrêt ou la ligne a peut-être changé de nom. <a href="/">Chercher sur la carte</a></p>',
    )
    return page.replace(f'  <link rel="canonical" href="{SITE}/">\n', '  <meta name="robots" content="noindex">\n')
