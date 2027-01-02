// Simulateur de correspondance : deux lignes au même arrêt, d'après les passages relevés les mêmes jours.

import { longDay, passagesOn } from './attente.js';
import { directionLabels, formatMinute } from './format.js';
import { el } from './dom.js';

export const CHANGE_M = 1; // temps pour changer de quai
const MIN_MARGIN_M = 2;
const MAX_MARGIN_M = 15;
const CHOICES = 3; // départs suivants proposés
const BARS_TO_M = 8;
const MIN_CASES = 30; // en dessous, une part ne veut rien dire
const DAYS_SHOWN = 5;

/** Un changement : tenu, sauvé par le retard du second, ou raté. */
export function outcome(arrival, planned, actual) {
  if (actual - arrival < CHANGE_M) return 'missed';
  return planned - arrival < CHANGE_M ? 'saved' : 'kept';
}

/** Départs suivants proposés après un départ prévu à `minute`. */
export function nextChoices(second, minute) {
  return second
    .map((dep, index) => ({ index, margin: dep.minute - minute }))
    .filter(({ margin }) => margin >= MIN_MARGIN_M && margin <= MAX_MARGIN_M)
    .slice(0, CHOICES);
}

/** Tous les changements relevés, rangés par marge prévue : Map(marge -> { kept, saved, missed }). */
export function countByMargin(first, second) {
  const counts = new Map();
  for (const iso of new Set(first.flatMap((d) => d.dates ?? []))) {
    const after = passagesOn(second, iso);
    for (const a of passagesOn(first, iso)) {
      for (const b of after) {
        const margin = b.planned - a.planned;
        if (margin < MIN_MARGIN_M || margin > MAX_MARGIN_M) continue;
        if (!counts.has(margin)) counts.set(margin, { kept: 0, saved: 0, missed: 0 });
        counts.get(margin)[outcome(a.actual, b.planned, b.actual)] += 1;
      }
    }
  }
  return counts;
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
export function dayByDay(firstDep, secondDep) {
  if (!firstDep.hasStats || !secondDep.hasStats) return [];
  return [...firstDep.dates].sort().reverse().flatMap((iso) => {
    const [a] = passagesOn([firstDep], iso);
    const [b] = passagesOn([secondDep], iso);
    return b ? [{ iso, arrival: a.actual, departure: b.actual, result: outcome(a.actual, b.planned, b.actual) }] : [];
  });
}

const WORDS = { kept: 'tenu', saved: 'sauvé', missed: 'raté' };

function track(name, a, b, result, word, scale, [first, second]) {
  const bar = el('i');
  const [left, right] = [scale(a), scale(b)].sort((x, y) => x - y);
  bar.style.left = `${left}%`;
  bar.style.width = `${right - left}%`;
  const dot = (at, line) => {
    const node = el('b', { className: 'pas', textContent: line.name });
    node.style.left = `${scale(at)}%`;
    node.style.background = line.color;
    return node;
  };
  const row = el('li', { className: result }, el('span', { textContent: name }),
    el('div', {}, bar, dot(a, first), dot(b, second)), el('span', { textContent: word }));
  row.setAttribute('aria-label', `${name} : ${formatMinute(a)} puis ${formatMinute(b)}, ${word}`);
  return row;
}

function pressed(button, on, action) {
  button.setAttribute('aria-pressed', String(on));
  button.addEventListener('click', action);
  return button;
}

/**
 * `first` et `second` : { departures, name, color } ; `series` : les autres lignes de l'arrêt ;
 * `choice` : { key, margin } gardé par la page, modifié par `choose`.
 */
export function renderConnection(box, { first, index, series, nameOf, lineOf, choice, choose, noun }) {
  box.hidden = !series.length;
  if (box.hidden) return;
  const labels = new Map();
  for (const line of new Set(series.map((s) => s.line))) {
    const same = series.filter((s) => s.line === line);
    directionLabels(same, nameOf).forEach((text, i) => labels.set(same[i], text));
  }
  const keyOf = (s) => `${s.line}|${s.next}`;
  const chips = series.map((s) => {
    const line = lineOf(s.line);
    const badge = el('span', { className: 'pas', textContent: line.name });
    badge.style.background = line.color;
    const on = choice.key === keyOf(s);
    return pressed(el('button', { type: 'button' }, badge, labels.get(s)), on, () => choose({ key: on ? null : keyOf(s), margin: null }));
  });
  const parts = [
    el('h2', { textContent: 'Et ta correspondance ?' }),
    el('p', { textContent: `Tu descends ici du ${noun} prévu à ${formatMinute(first.departures[index].minute)}. Tu prends quoi ensuite ?` }),
    el('div', { className: 'choix suite' }, ...chips),
  ];
  const picked = series.find((s) => keyOf(s) === choice.key);
  if (picked) parts.push(...result({ first, index, second: { departures: picked.parsed, ...lineOf(picked.line) }, choice, choose }));
  box.replaceChildren(...parts);
}

function result({ first, index, second, choice, choose }) {
  const dep = first.departures[index];
  const options = nextChoices(second.departures, dep.minute);
  if (!options.length) return [el('p', { textContent: `Aucun départ de cette ligne dans le quart d’heure qui suit ${formatMinute(dep.minute)}.` })];
  const option = options.find((o) => o.margin === choice.margin) ?? options[0];
  const target = second.departures[option.index];
  const parts = [el('div', { className: 'departs' }, ...options.map((o) => pressed(
    el('button', { type: 'button' }, el('b', { textContent: formatMinute(second.departures[o.index].minute) }), `${o.margin} min après`),
    o === option, () => choose({ key: choice.key, margin: o.margin }),
  )))];

  const counts = countByMargin(first.departures, second.departures);
  const cases = counts.get(option.margin);
  if (cases && casesOf(cases) >= MIN_CASES) {
    const part = shares(cases);
    parts.push(el('p', { className: 'grand', textContent: chance(part.kept + part.saved) }));
    const dots = el('div', { className: 'pastilles' });
    dots.setAttribute('aria-hidden', 'true');
    for (const kind of ['kept', 'saved', 'missed']) for (let i = 0; i < part[kind]; i += 1) dots.append(el('i', { className: kind }));
    parts.push(dots, el('p', { className: 'legende' },
      el('span', { className: 'kept', textContent: `${part.kept} tenus` }),
      el('span', { className: 'saved', textContent: `${part.saved} sauvés par le retard du second` }),
      el('span', { className: 'missed', textContent: `${part.missed} ratés` })));
    parts.push(el('p', { className: 'precision', textContent: `D’après ${casesOf(cases)} changements relevés à cet arrêt avec ${option.margin} min prévues, à toute heure. Il faut ${CHANGE_M} min pour changer.` }));
  } else {
    parts.push(el('p', { textContent: `Pas encore assez de changements relevés avec ${option.margin} min prévues.` }));
  }

  const days = dayByDay(dep, target).slice(0, DAYS_SHOWN);
  if (days.length) {
    const times = [dep.minute, target.minute, ...days.flatMap((d) => [d.arrival, d.departure])];
    const from = Math.min(...times);
    const span = Math.max(1, Math.max(...times) - from);
    const scale = (t) => 6 + (88 * (t - from)) / span;
    const lines = [first, second];
    parts.push(el('h3', { textContent: 'Ce changement, jour par jour' }), el('ul', { className: 'jours' },
      track('Prévu', dep.minute, target.minute, 'plan', `${option.margin} min`, scale, lines),
      ...days.map((d) => track(longDay(d.iso).split(' ').slice(0, 2).join(' '), d.arrival, d.departure, d.result, WORDS[d.result], scale, lines))));
  }

  const bars = [...counts].filter(([m, c]) => m <= BARS_TO_M && casesOf(c) >= MIN_CASES).sort(([a], [b]) => a - b);
  if (bars.length > 1) {
    parts.push(el('h3', { textContent: 'Selon le temps prévu entre les deux' }), el('ul', { className: 'marges' }, ...bars.map(([margin, c]) => {
      const part = shares(c);
      const fill = el('i');
      fill.style.width = `${part.kept + part.saved}%`;
      return el('li', { className: margin === option.margin ? 'choisie' : '' }, el('span', { textContent: `${margin} min` }),
        el('div', {}, fill), el('span', { textContent: `${part.kept + part.saved} %` }));
    })));
  }
  return parts;
}
