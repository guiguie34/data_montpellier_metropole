"""Affluence estimée des trams et des quais. Aucune donnée d'occupation n'est publiée.

La demande vient de `ridership.json` (voir tools/build_ridership.py) : trajets par jour, tranche
horaire et couple d'arrêts, tirés de l'enquête 2015 et, là où elle manque, de l'environnement des
arrêts. `context.py` y ajoute trains, événements et météo ; `crowding.py` simule les trams.
"""

import json
import re
import unicodedata
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from .parameters import DEFAULTS, Parameters, RidershipParams

PARIS = ZoneInfo("Europe/Paris")
DATA = Path(__file__).with_name("ridership.json")
SEASON = Path(__file__).with_name("season.json")

# Tranches horaires de l'enquête : début de chacune, en heures. La journée va de 5 h à 0 h 30.
BANDS = [5, 7, 8, 9, 11.5, 13.5, 15.5, 17, 18.5, 21, 24.5]

# --- Hypothèses par défaut (modifiables en base dans `settings`, domaine `ridership.*`). ---
STUDY_ON_HOLIDAY = DEFAULTS.ridership.study_on_holiday
OTHER_ON_HOLIDAY = DEFAULTS.ridership.other_on_holiday
# Loisirs dans « other » (le reste : santé, démarches…). Ils suivent le calendrier des achats, mesuré
# en Île-de-France, et non celui du travail : en vacances, jeunes et familles sortent davantage.
LEISURE_SHARE = DEFAULTS.ridership.leisure_share
SATURDAY = DEFAULTS.ridership.saturday
SUNDAY = DEFAULTS.ridership.sunday
# ---

# Ce qui amène les voyageurs. Leurs nombres s'additionnent ; ceux qui
# suivent les motifs de trajet peuvent être négatifs (dimanche, creux entre deux trains, tempête).
PURPOSES = ("work", "study", "shopping", "other")  # un jour de semaine scolaire, à cette date
CAUSES = (*PURPOSES, "day", "trains", "weather", "events")
NOBODY = (0.0,) * len(CAUSES)


def station_key(name: str) -> str:
    """Nom d'arrêt simplifié, pour rapprocher l'enquête et les horaires."""
    text = name.lower().replace("œ", "oe").replace("saint", "st")
    ascii_text = unicodedata.normalize("NFD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", ascii_text)


def public_holidays(year: int) -> set:
    a, b, c = year % 19, year // 100, year % 100
    h = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    k = (32 + 2 * (b % 4) + 2 * (c // 4) - h - c % 4) % 7
    m = (a + 11 * h + 22 * k) // 451
    month, day = divmod(h + k - 7 * m + 114, 31)
    easter = date(year, month, day + 1)
    fixed = [(1, 1), (5, 1), (5, 8), (7, 14), (8, 15), (11, 1), (11, 11), (12, 25)]
    return {date(year, *d) for d in fixed} | {easter + timedelta(d) for d in (1, 39, 50)}


def day_kind(day: date, holidays: list) -> str:
    """Type de jour, selon le calendrier scolaire et les jours fériés."""
    if day in public_holidays(day.year):
        return "holiday"
    kind = {5: "saturday", 6: "sunday"}.get(day.weekday(), "week")
    return f"{kind}_break" if any(a <= day < b for a, b in holidays) else kind


def with_leisure(other: float, shopping: float, leisure_share: float = LEISURE_SHARE) -> float:
    return leisure_share * shopping + (1 - leisure_share) * other


class Ridership:
    def __init__(self, data: dict, season: dict | None = None):
        self.season = season or {"kinds": {}, "dates": {}}
        self.holidays = [tuple(map(date.fromisoformat, p)) for p in data["school_holidays"]]
        self.trips = data["trips"]

    def day_factors(self, day: date, params: RidershipParams | None = None) -> tuple:
        """Coefficient de chaque motif selon le type de jour ; mesuré pour les achats."""
        p = DEFAULTS.ridership if params is None else params
        kind = day_kind(day, self.holidays)
        if kind in ("holiday", "sunday", "sunday_break"):
            study, other = 0.0, p.sunday
        else:
            study = p.study_on_holiday if kind.endswith("break") else 1.0
            other = p.other_on_holiday if kind.endswith("break") else 1.0
            if kind.startswith("saturday"):
                study, other = 0.0, other * p.saturday
        kinds = self.season["kinds"]
        shopping = kinds[kind][1] / kinds["week"][1] if kinds else other
        return other, study, shopping, with_leisure(other, shopping, p.leisure_share)

    def season_factors(self, day: date, params: RidershipParams | None = None) -> tuple:
        """Coefficient de chaque motif propre à cette date : Noël, Fête de la musique…"""
        p = DEFAULTS.ridership if params is None else params
        other, shopping = self.season["dates"].get(f"{day:%m-%d}", (1.0, 1.0))
        return other, 1.0, shopping, with_leisure(other, shopping, p.leisure_share)

    def day_name(self, day: date) -> str | None:
        """Ce qui distingue ce jour d'un jour de semaine scolaire."""
        return DAY_NAMES[day_kind(day, self.holidays)]


DAY_NAMES = {
    "week": None,
    "week_break": "Vacances scolaires",
    "saturday": "Samedi",
    "saturday_break": "Samedi de vacances",
    "sunday": "Dimanche",
    "sunday_break": "Dimanche",
    "holiday": "Jour férié",
}


def service_time(now: float) -> tuple:
    """Jour de service et heure ; après minuit, on est encore dans la journée précédente."""
    moment = datetime.fromtimestamp(now, PARIS)
    hour = moment.hour + moment.minute / 60 + moment.second / 3600
    if hour < BANDS[0]:
        return moment.date() - timedelta(1), hour + 24
    return moment.date(), hour


def band_at(hour: float) -> int | None:
    """Tranche de l'enquête, ou None quand les trams ne circulent pas."""
    if not BANDS[0] <= hour < BANDS[-1]:
        return None
    return next(i for i, end in enumerate(BANDS[1:]) if hour < end)


class Demand:
    """Voyageurs qui se présentent à un arrêt, selon l'heure, le jour et le contexte."""

    def __init__(self, ridership: Ridership, context=None):
        self.ridership = ridership
        self.context = context
        self.day = None
        self._ridership_params: RidershipParams | None = None
        self._params: Parameters = DEFAULTS
        self._context = context

    def prepare(self, now: float, params: Parameters | None = None, context=None) -> bool:
        """Fixe le jour et l'instantané de calcul ; False quand rien ne circule."""
        active = DEFAULTS if params is None else params
        ctx_active = self.context if context is None else context
        self._params = active
        self._context = ctx_active
        day, hour = service_time(now)
        self.midnight = datetime(day.year, day.month, day.day, tzinfo=PARIS).timestamp()
        if day != self.day or active.ridership != self._ridership_params:
            kinds = self.ridership.day_factors(day, params=active.ridership)
            dates = self.ridership.season_factors(day, params=active.ridership)
            self.day = day
            self._ridership_params = active.ridership
            self.tables = {}
            for line, pairs in self.ridership.trips.items():
                table = self.tables[line] = {}
                for origin, target, counts in pairs:
                    rates = table[origin, target] = []
                    for start, end, *band in zip(BANDS, BANDS[1:], *counts):
                        usual = [count / ((end - start) * 3600) for count in band]
                        usual = [n * k for n, k in zip(usual, dates)]
                        today = sum(n * k for n, k in zip(usual, kinds))
                        # Par seconde : chaque motif à cette date, type de jour, puis le total.
                        rates.append((*usual, today - sum(usual), today))
        self.surges = ctx_active.surges(self.ridership, params=active) if ctx_active else {}
        return band_at(hour) is not None

    def between(self, line: str, origin: str, target: str, start: float, end: float) -> tuple:
        """Voyageurs arrivés à `origin` pour `target` entre deux instants, selon CAUSES."""
        ordinary, trains, weather = (0.0,) * (len(PURPOSES) + 1), 0.0, 0.0
        rates = self.tables.get(line, {}).get((origin, target))
        if rates and end > start:
            band = band_at(((start + end) / 2 - self.midnight) / 3600)
            if band is not None:
                *parts, today = rates[band]
                ordinary = tuple(rate * (end - start) for rate in parts)
                if self._context:
                    duration = self._context.rail_duration(origin, target, start, end, params=self._params)
                    trains = today * (duration - (end - start))
                    weather = today * duration * (self._context.weather_factor(start, end) - 1)
        events = 0.0
        for surge in self.surges.get((line, origin, target), ()):
            events += surge.between(start, end)
        return *ordinary, trains, weather, events


def load_ridership() -> Ridership:
    return Ridership(*(json.loads(p.read_text(encoding="utf-8")) for p in (DATA, SEASON)))
