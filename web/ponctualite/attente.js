// Attente réelle : l'écart avec le véhicule précédent, qui dit si un retard se compense.

import { MIN_DAYS_FOR_STATS, formatMinute } from './format.js';
import { el, svg } from './dom.js';

export const FREQUENT_GAP_M = 15; // au-delà, on vise un horaire : c'est le retard qui compte
const MAX_GAP_M = 60; // un trou de service n'est pas une attente
const LATE_M = 3;
const SAME_GAP_M = 1;
const HOLE_M = 3;
const INK = '#f3f1d6';
const MUTED = '#a9c2bd';
const PANEL = '#123a45';

const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

export function longDay(iso) {
  const text = dayFmt.format(new Date(`${iso}T12:00:00Z`));
  return text[0].toUpperCase() + text.slice(1);
}

/** Passages relevés un jour donné, dans l'ordre de l'horaire : { index, planned, actual } en minutes. */
export function passagesOn(departures, iso) {
  return departures.flatMap((dep, index) => {
    const k = dep.hasStats ? dep.dates.indexOf(iso) : -1;
    return k < 0 ? [] : [{ index, planned: dep.minute, actual: dep.minute + dep.delays[k] / 60 }];
  });
}

/** Attente avant un départ, un jour donné ; `previous` est null si le départ d'avant n'a pas été relevé. */
export function waitBefore(departures, index, iso) {
  const passages = passagesOn(departures, iso);
  const at = passages.findIndex((p) => p.index === index);
  if (at < 0) return null;
  const me = passages[at];
  const around = passages.slice(Math.max(0, at - 2), at + 3);
  if (!at || passages[at - 1].index !== index - 1) return { me, previous: null, around };
  // Deux véhicules peuvent se doubler : le précédent est le dernier passé, pas le dernier prévu.
  const before = passages.filter((p) => p !== me && p.actual <= me.actual);
  if (!before.length) return { me, previous: null, around };
  const previous = before.reduce((a, b) => (b.actual > a.actual ? b : a));
  const gap = me.actual - previous.actual;
  const plannedGap = me.planned - passages[at - 1].planned;
  return { me, previous, around, gap, plannedGap, verdict: verdictOf(me.actual - me.planned, gap, plannedGap) };
}

function verdictOf(delay, gap, plannedGap) {
  const extra = gap - plannedGap;
  if (extra >= HOLE_M) return 'hole';
  if (extra > SAME_GAP_M) return 'longer';
  if (gap <= plannedGap / 2) return 'close';
  return delay >= LATE_M ? 'made-up' : 'same';
}

const meanWait = (gaps) => {
  const total = gaps.reduce((a, b) => a + b, 0);
  return total ? gaps.reduce((a, b) => a + b * b, 0) / 2 / total : 0;
};
const gapsOf = (times) => [...times].sort((a, b) => a - b).map((t, i, all) => t - all[i - 1]).slice(1);

/**
 * Bilan du sens : retard moyen, et attente en plus pour qui arrive au hasard (en minutes).
 * L'attente moyenne vaut la somme des carrés des écarts, divisée par deux fois leur somme.
 */
export function waitSummary(departures) {
  const dates = new Set(departures.flatMap((d) => d.dates ?? []));
  const delays = departures.flatMap((d) => d.delays ?? []);
  const planned = [];
  const actual = [];
  for (const iso of dates) {
    let run = [];
    const close = () => {
      planned.push(...gapsOf(run.map((p) => p.planned)));
      actual.push(...gapsOf(run.map((p) => p.actual)));
      run = [];
    };
    for (const p of passagesOn(departures, iso)) {
      const last = run.at(-1);
      // Un départ non relevé ne doit pas passer pour une longue attente.
      if (last && (p.index !== last.index + 1 || p.planned - last.planned > MAX_GAP_M)) close();
      run.push(p);
    }
    close();
  }
  if (!planned.length) return null;
  return {
    delay: delays.reduce((a, b) => a + b, 0) / delays.length / 60,
    extraWait: Math.max(0, meanWait(actual) - meanWait(planned)),
  };
}

/** Le bloc n'a de sens que si les passages sont rapprochés et assez observés. */
export function isFrequent(departures, index) {
  const dep = departures[index];
  return index > 0 && dep.days >= MIN_DAYS_FOR_STATS && dep.hasStats
    && dep.minute - departures[index - 1].minute <= FREQUENT_GAP_M;
}

/** Durée arrondie à 10 secondes : « 40 s », « 5 min 30 ». */
export function formatDuration(minutes) {
  const seconds = Math.round(Math.abs(minutes) * 6) * 10;
  if (seconds < 60) return `${seconds} s`;
  const rest = seconds % 60;
  return `${Math.floor(seconds / 60)} min${rest ? ` ${rest}` : ''}`;
}

const TITLES = {
  'made-up': 'Le retard se compense',
  same: 'L’attente reste normale',
  close: 'Il suit le précédent de près',
  longer: 'L’attente s’allonge un peu',
  hole: 'Il y a un vrai trou avant lui',
};

function drawLadder(wait, color) {
  const times = wait.around.flatMap((p) => [p.planned, p.actual]);
  const from = Math.min(...times);
  const x = (t) => 54 + (300 * (t - from)) / Math.max(1, Math.max(...times) - from);
  const root = svg('svg', { viewBox: '0 0 368 128', role: 'img', 'aria-label': 'Passages prévus et réels autour de ce départ' });
  root.append(svg('text', { x: 0, y: 36, class: 'rang' }, 'prévu'), svg('text', { x: 0, y: 98, class: 'rang' }, 'réel'));
  const label = (a, b, y, className) => {
    const [left, right] = [x(a), x(b)].sort((m, n) => m - n);
    const minutes = Math.round(Math.abs(b - a));
    if (right - left > 15) {
      root.append(svg('text', { x: (left + right) / 2, y, class: className }, `${minutes}${right - left > 46 ? ' min' : ''}`));
    }
  };
  for (const p of wait.around) {
    const mine = p === wait.me || p.index === wait.me.index;
    const ink = mine ? INK : color;
    root.append(
      svg('line', { x1: x(p.planned), y1: 32, x2: x(p.actual), y2: 94, stroke: ink, 'stroke-width': mine ? 3 : 2, opacity: mine ? 1 : 0.55 }),
      svg('circle', { cx: x(p.planned), cy: 32, r: 4, fill: PANEL, stroke: mine ? INK : MUTED, 'stroke-width': 2 }),
      svg('circle', { cx: x(p.actual), cy: 94, r: mine ? 8 : 6, fill: ink }),
    );
  }
  const pairs = (list) => list.slice(1).map((t, i) => [list[i], t]);
  for (const [a, b] of pairs(wait.around.map((p) => p.planned))) label(a, b, 16, 'ecart');
  const actual = wait.around.map((p) => p.actual).sort((a, b) => a - b);
  for (const [a, b] of pairs(actual)) label(a, b, 120, 'ecart reel');
  return root;
}

/** Avance ou retard d'un passage, en minutes, dit en toutes lettres. */
export function describePassage(delay) {
  if (Math.abs(delay) < 1) return { title: 'Il est passé à l’heure', detail: 'à l’heure prévue' };
  const late = delay > 0;
  return {
    title: late ? 'Il est passé en retard' : 'Il est passé en avance',
    detail: `${formatDuration(delay)} ${late ? 'après' : 'avant'} l’heure prévue`,
  };
}

/** Passages espacés, ou premier départ : on vise un horaire, seul le retard de ce jour-là compte. */
function renderSpaced(box, { departures, index, iso, noun }) {
  const me = passagesOn(departures, iso).find((p) => p.index === index);
  box.hidden = !me;
  if (!me) return;
  const { title, detail } = describePassage(me.actual - me.planned);
  const gap = index ? me.planned - departures[index - 1].minute : null;
  const why = gap === null ? `C’est le premier ${noun} de la journée` : `Le ${noun} d’avant est prévu ${gap} min plus tôt`;
  box.replaceChildren(
    el('h2', { textContent: title }),
    el('p', {}, `${longDay(iso)}, il est passé à `, el('b', { textContent: formatMinute(me.actual) }), `, ${detail}.`),
    el('p', { className: 'precision', textContent: `${why} : mieux vaut viser l’horaire. Touche un point du nuage pour voir un autre jour.` }),
  );
}

/** Remplit le bloc ; `noun` vaut « tram » ou « bus ». */
export function renderWait(box, { departures, index, iso, color, noun }) {
  if (!isFrequent(departures, index)) {
    renderSpaced(box, { departures, index, iso, noun });
    return;
  }
  const wait = waitBefore(departures, index, iso);
  box.hidden = !wait;
  if (!wait) return;
  const { me, previous, gap, plannedGap, verdict } = wait;
  const sentence = el('p', {}, `${longDay(iso)}, il est passé à `, el('b', { textContent: formatMinute(me.actual) }));
  if (previous) {
    const between = Math.round(gap);
    sentence.append(` et le ${noun} d’avant à ${formatMinute(previous.actual)} : `,
      el('b', { textContent: between ? `${between} min entre les deux` : 'ils se suivaient' }),
      `, ${between ? 'pour' : 'au lieu de'} ${plannedGap} min prévue${plannedGap > 1 ? 's' : ''}.`);
  } else {
    sentence.append(`. Le ${noun} d’avant n’a pas été relevé ce jour-là.`);
  }
  const summary = waitSummary(departures);
  box.replaceChildren(
    el('h2', { textContent: previous ? TITLES[verdict] : 'Attente inconnue ce jour-là' }),
    sentence,
    drawLadder(wait, color),
    ...(summary ? [el('dl', {},
      el('div', {}, el('dt', { textContent: summary.delay < 0 ? 'd’avance en moyenne' : 'de retard en moyenne' }),
        el('dd', { textContent: formatDuration(summary.delay) })),
      el('div', {}, el('dt', { textContent: 'd’attente en plus' }), el('dd', { textContent: formatDuration(summary.extraWait) })))] : []),
    el('p', { className: 'precision', textContent: 'En moyenne sur la journée, à cet arrêt et dans ce sens, si tu viens sans regarder l’horaire. Touche un point du nuage pour voir un autre jour.' }),
  );
}
