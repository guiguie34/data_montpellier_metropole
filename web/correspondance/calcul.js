// Calculs du simulateur de correspondance, d'après les passages relevés les mêmes jours.

import { passagesOn } from '../ponctualite/attente.js';

export const CHANGE_M = 1; // temps pour changer de quai au même arrêt
const MIN_MARGIN_M = 2;
const MAX_MARGIN_M = 15;
const CHOICES = 3; // départs suivants proposés
export const MIN_CASES = 30; // en dessous, une part ne veut rien dire
const NEAR_M = 250; // arrêts voisins, à vol d'oiseau
const MAX_NEAR = 4;
const DETOUR = 1.3; // on ne marche pas en ligne droite
const WALK_M_PER_MIN = 75;

/** Un changement : tenu, sauvé par le retard du second, ou raté. */
export function outcome(arrival, planned, actual, change = CHANGE_M) {
  if (actual - arrival < change) return 'missed';
  return planned - arrival < change ? 'saved' : 'kept';
}

/** Départs suivants proposés après un départ prévu à `minute`. */
export function nextChoices(second, minute, change = CHANGE_M) {
  return second
    .map((dep, index) => ({ index, margin: dep.minute - minute }))
    .filter(({ margin }) => margin >= Math.max(MIN_MARGIN_M, change) && margin <= MAX_MARGIN_M + change)
    .slice(0, CHOICES);
}

/** Tous les changements relevés, rangés par marge prévue : Map(marge -> { kept, saved, missed }). */
export function countByMargin(first, second, change = CHANGE_M) {
  const counts = new Map();
  for (const iso of new Set(first.flatMap((d) => d.dates ?? []))) {
    const after = passagesOn(second, iso);
    for (const a of passagesOn(first, iso)) {
      for (const b of after) {
        const margin = b.planned - a.planned;
        if (margin < MIN_MARGIN_M || margin > MAX_MARGIN_M + change) continue;
        if (!counts.has(margin)) counts.set(margin, { kept: 0, saved: 0, missed: 0 });
        counts.get(margin)[outcome(a.actual, b.planned, b.actual, change)] += 1;
      }
    }
  }
  return counts;
}

/** Changements semblables : même marge prévue, à une minute près. Une seule marge donnerait des parts trop hésitantes. */
export function similarCases(counts, margin) {
  const sum = { kept: 0, saved: 0, missed: 0 };
  for (const near of [margin - 1, margin, margin + 1]) {
    for (const kind of Object.keys(sum)) sum[kind] += counts.get(near)?.[kind] ?? 0;
  }
  return sum;
}

// Poids des changements semblables, en jours. Mesuré en prédisant chaque jour par les autres (28 au 31 décembre 2026).
const SIMILAR_WEIGHT_DAYS = 16;

/** Chances sur 100 : les jours du changement précis comptent d'autant plus qu'ils sont nombreux. */
export function estimate(similar, days) {
  const held = days.filter((d) => d.result !== 'missed').length;
  const share = (similar.kept + similar.saved) / casesOf(similar);
  return (100 * (held + SIMILAR_WEIGHT_DAYS * share)) / (days.length + SIMILAR_WEIGHT_DAYS);
}

export const casesOf = (c) => c.kept + c.saved + c.missed;

/** Parts sur 100 dont la somme fait toujours 100. */
export function shares(c) {
  const total = casesOf(c);
  const kept = Math.round((100 * c.kept) / total);
  const saved = Math.min(100 - kept, Math.round((100 * c.saved) / total));
  return { kept, saved, missed: 100 - kept - saved };
}

/** Part sur 100 dite à la dizaine : quelques dizaines de cas ne permettent pas mieux. */
export function chance(share) {
  const tenth = Math.round(share / 10);
  if (tenth === 10) return 'Ça marche presque toujours.';
  return tenth ? `Ça marche environ ${tenth} fois sur 10.` : 'Ça ne marche presque jamais.';
}

/** Le même changement, jour après jour, du plus récent au plus ancien. */
export function dayByDay(firstDep, secondDep, change = CHANGE_M) {
  if (!firstDep.hasStats || !secondDep.hasStats) return [];
  return [...firstDep.dates].sort().reverse().flatMap((iso) => {
    const [a] = passagesOn([firstDep], iso);
    const [b] = passagesOn([secondDep], iso);
    return b ? [{ iso, arrival: a.actual, departure: b.actual, result: outcome(a.actual, b.planned, b.actual, change) }] : [];
  });
}

/** Distance à vol d'oiseau en mètres ; exacte à cette échelle. */
function metres(a, b) {
  const north = (a.lat - b.lat) * 111_200;
  const east = (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(north, east);
}

/** Minutes pour rejoindre un arrêt voisin à pied, arrondies vers le haut. */
export const walkMinutes = (distance) => Math.max(CHANGE_M, Math.ceil((distance * DETOUR) / WALK_M_PER_MIN));

/** Minutes entre deux lignes, d'un même arrêt ou de deux voisins : à pied, entre les endroits où elles s'arrêtent. */
export function changeMinutes(from, fromLine, to, toLine) {
  // Sans endroits séparés, toutes les lignes de l'arrêt se prennent au même point.
  const spots = (stop, line) => {
    const served = (stop.places ?? []).filter((place) => place.lines.includes(line));
    return served.length ? served : [stop];
  };
  return walkMinutes(Math.min(...spots(from, fromLine).flatMap((a) => spots(to, toLine).map((b) => metres(a, b)))));
}

/**
 * Arrêts tout proches qui apportent une ligne de plus, du plus proche au plus loin.
 * `wanted` : arrêt déjà choisi, toujours gardé s'il est assez près ; sinon le trajet retour perdrait sa marche.
 */
export function nearbyStops(stop, stops, wanted = null) {
  const near = stops
    .map((other) => ({ stop: other, distance: metres(stop, other) }))
    .filter(({ stop: other, distance }) => other.id !== stop.id && distance <= NEAR_M)
    .sort((a, b) => a.distance - b.distance);
  const known = new Set(stop.lines);
  const kept = [];
  for (const { stop: other } of near) {
    if (other.id !== wanted && (kept.length >= MAX_NEAR || other.lines.every((line) => known.has(line)))) continue;
    other.lines.forEach((line) => known.add(line));
    kept.push(other);
  }
  return kept;
}

/** Sens inverse d'une série, si la ligne n'en a que deux à cet arrêt. */
export function opposite(series, { line, next }) {
  const same = series.filter((s) => s.line === line);
  return same.length === 2 ? same.find((s) => s.next !== next) ?? null : null;
}

/** Au moins un départ de cet arrêt a été relevé pour ce type de jour. */
export const isMeasured = (payload, dayType) => (payload.types[dayType] ?? [])
  .some((s) => s.departures.some((d) => d.length >= 8));

/** Type de jour d'ouverture : celui d'aujourd'hui s'il a des mesures, sinon le premier qui en a. */
export function measuredDayType(payload, order) {
  return [payload.today, ...order].find((id) => isMeasured(payload, id)) ?? null;
}

/** Choix écrits dans l'adresse : on peut revenir en arrière, recharger ou partager la page. */
export function writeChoices({ stop, from, to, minute, dayType }) {
  const query = new URLSearchParams();
  if (stop) query.set('arret', stop);
  if (from) query.set('de', `${from.line}.${from.next}`);
  if (to) query.set('vers', `${to.stop}.${to.line}.${to.next}`);
  if (Number.isFinite(minute)) query.set('h', `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`);
  if (dayType) query.set('jour', dayType);
  return String(query);
}

export function readChoices(search) {
  const query = new URLSearchParams(search);
  const split = (name, size) => {
    const parts = (query.get(name) ?? '').split('.');
    return parts.length === size && parts.every(Boolean) ? parts : null;
  };
  const from = split('de', 2);
  const to = split('vers', 3);
  const clock = /^(\d{1,2}):(\d{2})$/.exec(query.get('h') ?? '');
  return {
    stop: query.get('arret')?.trim() || null,
    from: from && { line: from[0], next: from[1] },
    to: to && { stop: to[0], line: to[1], next: to[2] },
    minute: clock ? Number(clock[1]) * 60 + Number(clock[2]) : null,
    dayType: query.get('jour') || null,
  };
}
