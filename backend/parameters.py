"""Paramètres en base : instantané immuable, valeurs par défaut et validation.

Un instantané (`Parameters`) rassemble tout ce qui peut être ajusté en SQL sans redémarrer :
parc de véhicules, gares SNCF, clubs suivis et hypothèses chiffrées. Il est construit hors des
calculs puis remplacé atomiquement.
"""

import logging
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timezone
from types import MappingProxyType

from . import fleet as default_fleet

log = logging.getLogger(__name__)

MAX_VALUE = 1_000_000


@dataclass(frozen=True)
class VehicleModel:
    maker: str
    name: str
    energy: str | None
    length: float | int | None
    years: str | None
    livery: str | None

    def to_dict(self) -> dict:
        return {
            "maker": self.maker,
            "name": self.name,
            "energy": self.energy,
            "length": self.length,
            "years": self.years,
            "black": self.livery == "black",
            "livery": self.livery,
        }


@dataclass(frozen=True)
class ContextParams:
    train_weights: Mapping[str, float]
    after_train_min: tuple[float, float, float]
    before_train_min: tuple[float, float, float]
    before_event_min: tuple[float, float, float]
    after_event_min: tuple[float, float, float]
    stay_min: float
    rain: float
    heavy_rain: float
    heat: float
    storm: float
    rain_mm: float
    heavy_rain_mm: float
    heat_c: float
    storm_kmh: float


@dataclass(frozen=True)
class EventsParams:
    filling: float
    tram_share: float
    tram_reach_m: float
    max_walk_m: float
    near_stop_m: float
    visitors_per_stand: float
    weekend: float
    opening: tuple[float, float]
    match_min: float
    max_show_hours: float
    min_crowd: float


@dataclass(frozen=True)
class CrowdingParams:
    passengers_per_meter: float
    crush: float
    default_length_m: float
    default_bustram_length_m: float
    load_levels: tuple[float, float]
    platform_levels: tuple[float, float]
    busy_platform: float
    max_wait_s: float
    short_turn_share: float
    first_gap_s: float
    run_s: float


@dataclass(frozen=True)
class RidershipParams:
    study_on_holiday: float
    other_on_holiday: float
    leisure_share: float
    saturday: float
    sunday: float


@dataclass(frozen=True)
class Parameters:
    """Instantané immuable et complet des paramètres actifs."""

    fleet: Mapping[str, VehicleModel]
    rail_stops: Mapping[str, tuple[str, ...]]
    rail_share: Mapping[str, tuple[float, float]]
    clubs: tuple[str, ...]
    context: ContextParams
    events: EventsParams
    crowding: CrowdingParams
    ridership: RidershipParams

    def model_of(self, vehicle_id: str) -> dict | None:
        model = self.fleet.get(vehicle_id)
        return None if model is None else model.to_dict()


def _default_fleet_map() -> Mapping[str, VehicleModel]:
    return MappingProxyType(
        {
            vid: VehicleModel(
                maker=info["maker"],
                name=info["name"],
                energy=info["energy"],
                length=info["length"],
                years=info["years"],
                livery=info["livery"],
            )
            for vid, info in default_fleet.MODELS.items()
        }
    )


DEFAULT_CONTEXT = ContextParams(
    train_weights=MappingProxyType({"TGV": 3, "OUIGO": 3, "INTERCITES": 2, "Car": 0.3}),
    after_train_min=(3, 6, 15),
    before_train_min=(50, 30, 12),
    before_event_min=(110, 50, 10),
    after_event_min=(0, 15, 50),
    stay_min=75,
    rain=1.05,
    heavy_rain=1.10,
    heat=0.95,
    storm=0.90,
    rain_mm=0.3,
    heavy_rain_mm=4,
    heat_c=34,
    storm_kmh=80,
)

DEFAULT_EVENTS = EventsParams(
    filling=0.6,
    tram_share=0.42,
    tram_reach_m=1400,
    max_walk_m=2000,
    near_stop_m=150,
    visitors_per_stand=160,
    weekend=1.6,
    opening=(10.5, 21.5),
    match_min=115,
    max_show_hours=5,
    min_crowd=40,
)

DEFAULT_CROWDING = CrowdingParams(
    passengers_per_meter=6.3,
    crush=1.25,
    default_length_m=38,
    default_bustram_length_m=12.2,
    load_levels=(0.35, 0.70),
    platform_levels=(15, 40),
    busy_platform=57,
    max_wait_s=1800,
    short_turn_share=0.5,
    first_gap_s=480,
    run_s=90,
)

DEFAULT_RIDERSHIP = RidershipParams(
    study_on_holiday=0.15,
    other_on_holiday=0.90,
    leisure_share=0.73,
    saturday=0.75,
    sunday=0.45,
)

DEFAULT_RAIL_STOPS = MappingProxyType(
    {
        "87773002": ("garestroch", "garestrochrepublique"),
        "87688887": ("garesuddefrance",),
    }
)

DEFAULT_RAIL_SHARE = MappingProxyType(
    {
        "garestroch": (0.14, 0.17),
        "garestrochrepublique": (0.14, 0.17),
        "garesuddefrance": (0.5, 0.5),
    }
)

DEFAULT_CLUBS = tuple(
    sorted(("Montpellier", "Montpellier Rugby", "Montpellier Handball", "Montpellier Volley"))
)

DEFAULTS = Parameters(
    fleet=_default_fleet_map(),
    rail_stops=DEFAULT_RAIL_STOPS,
    rail_share=DEFAULT_RAIL_SHARE,
    clubs=DEFAULT_CLUBS,
    context=DEFAULT_CONTEXT,
    events=DEFAULT_EVENTS,
    crowding=DEFAULT_CROWDING,
    ridership=DEFAULT_RIDERSHIP,
)


# ---------- Validation ----------


def _clean_real(value: float, digits: int = 4, *, prefer_int: bool = False) -> float | int:
    """Arrondit un `real` PostgreSQL (float32) pour supprimer le bruit binaire (ex. 40.9)."""
    rounded = round(float(value), digits)
    if prefer_int and rounded.is_integer():
        return int(rounded)
    return rounded


def _is_number(value) -> bool:
    """Nombre utilisable ; au-delà du million, c'est une faute de frappe (NaN est refusé aussi)."""
    return isinstance(value, (int, float)) and not isinstance(value, bool) and abs(value) <= MAX_VALUE


def _num(value, *, min_value: float | None = None, max_value: float | None = None, strict_min: bool = False):
    if not _is_number(value):
        raise ValueError("nombre d'au plus un million attendu")
    if min_value is not None:
        if (value <= min_value) if strict_min else (value < min_value):
            op = ">" if strict_min else ">="
            raise ValueError(f"doit être {op} {min_value}")
    if max_value is not None and value > max_value:
        raise ValueError(f"doit être <= {max_value}")
    return value


def _share(value):
    return _num(value, min_value=0.0, max_value=1.0)


def _positive(value):
    return _num(value, min_value=0.0, strict_min=True)


def _non_negative(value):
    return _num(value, min_value=0.0)


def _seq(value, length: int) -> tuple:
    if not isinstance(value, (list, tuple)) or len(value) != length:
        raise ValueError(f"liste de longueur {length} attendue")
    if not all(_is_number(v) for v in value):
        raise ValueError("nombres d'au plus un million attendus")
    return tuple(value)


def _inc_pair(value, *, min_value: float = 0.0, max_value: float | None = None) -> tuple[float, float]:
    low, high = _seq(value, 2)
    if low < min_value or low >= high:
        raise ValueError("bornes strictement croissantes attendues")
    if max_value is not None and high > max_value:
        raise ValueError(f"borne supérieure > {max_value}")
    return low, high


def _inc_triple(value) -> tuple[float, float, float]:
    a, b, c = _seq(value, 3)
    if not (0 <= a < b < c):
        raise ValueError("trois bornes positives strictement croissantes attendues")
    return a, b, c


def _dec_triple(value) -> tuple[float, float, float]:
    a, b, c = _seq(value, 3)
    if not (a > b > c >= 0):
        raise ValueError("trois bornes positives strictement décroissantes attendues")
    return a, b, c


def _train_weights(value) -> Mapping[str, float]:
    if not isinstance(value, dict):
        raise ValueError("objet JSON attendu")
    cleaned = {}
    for kind, weight in value.items():
        if not isinstance(kind, str) or not kind.strip():
            raise ValueError("clé de type de train invalide")
        cleaned[kind] = _non_negative(weight)
    return MappingProxyType(cleaned)


# Clé `settings` -> (domaine, attribut, validateur)
SETTING_SPECS: dict[str, tuple[str, str, object]] = {
    "context.train_weights": ("context", "train_weights", _train_weights),
    "context.after_train_min": ("context", "after_train_min", _inc_triple),
    "context.before_train_min": ("context", "before_train_min", _dec_triple),
    "context.before_event_min": ("context", "before_event_min", _dec_triple),
    "context.after_event_min": ("context", "after_event_min", _inc_triple),
    "context.stay_min": ("context", "stay_min", _positive),
    "context.rain": ("context", "rain", _positive),
    "context.heavy_rain": ("context", "heavy_rain", _positive),
    "context.heat": ("context", "heat", _positive),
    "context.storm": ("context", "storm", _positive),
    "context.rain_mm": ("context", "rain_mm", _positive),
    "context.heavy_rain_mm": ("context", "heavy_rain_mm", _positive),
    "context.heat_c": ("context", "heat_c", _num),
    "context.storm_kmh": ("context", "storm_kmh", _positive),
    "events.filling": ("events", "filling", _share),
    "events.tram_share": ("events", "tram_share", _share),
    "events.tram_reach_m": ("events", "tram_reach_m", _positive),
    "events.max_walk_m": ("events", "max_walk_m", _non_negative),
    "events.near_stop_m": ("events", "near_stop_m", _non_negative),
    "events.visitors_per_stand": ("events", "visitors_per_stand", _non_negative),
    "events.weekend": ("events", "weekend", _positive),
    "events.opening": ("events", "opening", lambda v: _inc_pair(v, min_value=0.0, max_value=24.0)),
    "events.match_min": ("events", "match_min", _positive),
    "events.max_show_hours": ("events", "max_show_hours", _positive),
    "events.min_crowd": ("events", "min_crowd", _non_negative),
    "crowding.passengers_per_meter": ("crowding", "passengers_per_meter", _positive),
    "crowding.crush": ("crowding", "crush", _positive),
    "crowding.default_length_m": ("crowding", "default_length_m", _positive),
    "crowding.default_bustram_length_m": ("crowding", "default_bustram_length_m", _positive),
    "crowding.load_levels": ("crowding", "load_levels", _inc_pair),
    "crowding.platform_levels": ("crowding", "platform_levels", _inc_pair),
    "crowding.busy_platform": ("crowding", "busy_platform", _positive),
    "crowding.max_wait_s": ("crowding", "max_wait_s", _positive),
    "crowding.short_turn_share": ("crowding", "short_turn_share", _share),
    "crowding.first_gap_s": ("crowding", "first_gap_s", _non_negative),
    "crowding.run_s": ("crowding", "run_s", _positive),
    "ridership.study_on_holiday": ("ridership", "study_on_holiday", _non_negative),
    "ridership.other_on_holiday": ("ridership", "other_on_holiday", _non_negative),
    "ridership.leisure_share": ("ridership", "leisure_share", _share),
    "ridership.saturday": ("ridership", "saturday", _non_negative),
    "ridership.sunday": ("ridership", "sunday", _non_negative),
}


def default_setting(key: str):
    """Valeur par défaut du code pour une clé de `settings`."""
    domain, attr, _ = SETTING_SPECS[key]
    return getattr(getattr(DEFAULTS, domain), attr)


def _as_dt(value) -> datetime:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return datetime.fromtimestamp(value, timezone.utc)
    return value


def _build_fleet(rows, warnings: dict[str, str]) -> Mapping[str, VehicleModel]:
    if not rows:
        warnings["table:vehicles"] = "table vehicles vide, valeurs par défaut utilisées"
        return DEFAULTS.fleet
    result: dict[str, VehicleModel] = {}
    for row in rows:
        vid = row["id"]
        maker = row["maker"]
        name = row["name"]
        if not isinstance(vid, str) or not vid.strip() or not isinstance(maker, str) or not isinstance(name, str):
            warnings[f"vehicles:{vid!r}"] = "ligne invalide ignorée"
            continue
        raw_len = row["length"]
        length = None
        if raw_len is not None:
            if _is_number(raw_len) and raw_len > 0:
                length = _clean_real(raw_len, digits=4, prefer_int=True)
            else:
                warnings[f"vehicles:{vid}:length"] = f"longueur invalide ({raw_len!r}), ignorée"
        result[vid] = VehicleModel(
            maker=maker,
            name=name,
            energy=row["energy"],
            length=length,
            years=row["years"],
            livery=row["livery"],
        )
    if not result:
        warnings["table:vehicles"] = "aucun véhicule valide en base, valeurs par défaut utilisées"
        return DEFAULTS.fleet
    return MappingProxyType(result)


def _build_rail(rows, warnings: dict[str, str]) -> tuple[Mapping[str, tuple[str, ...]], Mapping[str, tuple[float, float]]]:
    if not rows:
        warnings["table:rail_stations"] = "table rail_stations vide, valeurs par défaut utilisées"
        return DEFAULTS.rail_stops, DEFAULTS.rail_share
    stops_by_id: dict[str, list[str]] = {}
    shares: dict[str, tuple[float, float]] = {}
    for row in rows:
        station_id = row["id"]
        stop_key = row["stop_key"]
        boarding = row["boarding_share"]
        alighting = row["alighting_share"]
        if (
            not isinstance(station_id, str)
            or not station_id.strip()
            or not isinstance(stop_key, str)
            or not stop_key.strip()
        ):
            warnings[f"rail_stations:{station_id!r}:{stop_key!r}"] = "identifiant invalide ignoré"
            continue
        if not (_is_number(boarding) and 0.0 <= boarding <= 1.0 and _is_number(alighting) and 0.0 <= alighting <= 1.0):
            warnings[f"rail_stations:{station_id}:{stop_key}"] = (
                f"parts invalides ({boarding!r}, {alighting!r}) : doivent être dans [0, 1]"
            )
            continue
        stops_by_id.setdefault(station_id, []).append(stop_key)
        shares[stop_key] = (_clean_real(boarding, digits=5), _clean_real(alighting, digits=5))
    if not stops_by_id:
        warnings["table:rail_stations"] = "aucune gare valide en base, valeurs par défaut utilisées"
        return DEFAULTS.rail_stops, DEFAULTS.rail_share
    rail_stops = MappingProxyType({k: tuple(sorted(set(v))) for k, v in sorted(stops_by_id.items())})
    return rail_stops, MappingProxyType(shares)


def _build_clubs(rows, warnings: dict[str, str]) -> tuple[str, ...]:
    if not rows:
        warnings["table:clubs"] = "table clubs vide, valeurs par défaut utilisées"
        return DEFAULTS.clubs
    names = []
    for row in rows:
        name = row if isinstance(row, str) else row["name"]
        if not isinstance(name, str) or not name.strip():
            warnings[f"clubs:{name!r}"] = "nom de club invalide ignoré"
            continue
        names.append(name.strip())
    if not names:
        warnings["table:clubs"] = "aucun club valide en base, valeurs par défaut utilisées"
        return DEFAULTS.clubs
    return tuple(sorted(set(names)))


def _active_settings(rows, now: datetime | float | None) -> dict[str, object]:
    """Retient pour chaque clé la ligne au plus grand `valid_from <= now`."""
    cutoff = None if now is None else _as_dt(now)
    chosen: dict[str, tuple[datetime | None, object]] = {}
    for row in rows:
        key = row["key"]
        valid_from = row["valid_from"] if "valid_from" in row else None
        if valid_from is not None:
            dt = _as_dt(valid_from)
            if cutoff is not None and dt > cutoff:
                continue
            prev = chosen.get(key)
            if prev is not None and prev[0] is not None and dt < prev[0]:
                continue
            chosen[key] = (dt, row["value"])
        else:
            chosen[key] = (None, row["value"])
    return {k: v for k, (_, v) in chosen.items()}


def build_parameters(
    *,
    vehicles=(),
    rail_stations=(),
    clubs=(),
    settings=(),
    now: datetime | float | None = None,
) -> tuple[Parameters, dict[str, str]]:
    """Construit un instantané immuable à partir des lignes lues en base, avec les anomalies."""
    warnings: dict[str, str] = {}
    fleet = _build_fleet(vehicles, warnings)
    rail_stops, rail_share = _build_rail(rail_stations, warnings)
    club_list = _build_clubs(clubs, warnings)

    active = _active_settings(settings, now)
    values = {
        "context": {f: getattr(DEFAULT_CONTEXT, f) for f in ContextParams.__dataclass_fields__},
        "events": {f: getattr(DEFAULT_EVENTS, f) for f in EventsParams.__dataclass_fields__},
        "crowding": {f: getattr(DEFAULT_CROWDING, f) for f in CrowdingParams.__dataclass_fields__},
        "ridership": {f: getattr(DEFAULT_RIDERSHIP, f) for f in RidershipParams.__dataclass_fields__},
    }

    if not active:
        warnings["table:settings"] = "table settings vide (ou aucune entrée active), valeurs par défaut utilisées"
    else:
        for key in sorted(active):
            if key not in SETTING_SPECS:
                warnings[f"unknown:{key}"] = "clé inconnue ignorée"
        for key, (domain, attr, validate) in SETTING_SPECS.items():
            if key not in active:
                warnings[f"settings:{key}"] = "clé absente, valeur par défaut utilisée"
                continue
            raw = active[key]
            try:
                values[domain][attr] = validate(raw)
            except (TypeError, ValueError) as err:
                warnings[f"settings:{key}"] = f"valeur invalide ({raw!r}) : {err}, valeur par défaut utilisée"

    params = Parameters(
        fleet=fleet,
        rail_stops=rail_stops,
        rail_share=rail_share,
        clubs=club_list,
        context=ContextParams(**values["context"]),
        events=EventsParams(**values["events"]),
        crowding=CrowdingParams(**values["crowding"]),
        ridership=RidershipParams(**values["ridership"]),
    )
    return params, warnings


def log_warnings(current: dict[str, str], seen: dict[str, str]) -> None:
    """Journalise chaque anomalie une seule fois tant que son message ne change pas."""
    for key, msg in sorted(current.items()):
        if seen.get(key) != msg:
            log.warning("Paramètre %s : %s", key, msg)
    seen.clear()
    seen.update(current)
