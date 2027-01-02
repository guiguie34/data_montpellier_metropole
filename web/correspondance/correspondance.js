// Simulateur de correspondance : où l'on change, avec quoi on arrive, avec quoi on repart.

import { serviceMinute } from '../clock.js';
import { askedStop, recall, remember, setStop, whenVisible } from '../nav.js';
import { createStopSearch, searchableStations } from '../ponctualite/arrets.js';
import { longDay } from '../ponctualite/attente.js';
import { el } from '../ponctualite/dom.js';
import {
  DAY_TYPES,
  directionLabels,
  formatMinute,
  lineTone,
  nearestDepartureIndex,
  nextDepartureIndex,
  normalizeSearch,
  parseDeparture,
} from '../ponctualite/format.js';
import {
  MIN_CASES,
  casesOf,
  chance,
  changeMinutes,
  countByMargin,
  dayByDay,
  estimate,
  isMeasured,
  measuredDayType,
  nearbyStops,
  nextChoices,
  opposite,
  readChoices,
  shares,
  similarCases,
  writeChoices,
} from './calcul.js';

const $ = (id) => document.getElementById(id);
const BARS_TO_M = 10;
const DAYS_SHOWN = 5;
const HUBS = 8; // arrêts de correspondance proposés d'emblée
const WORDS = { kept: 'tenu', saved: 'sauvé', missed: 'raté' };
const DAY_ORDER = DAY_TYPES.map((d) => d.id);

const state = {
  lines: new Map(),
  names: new Map(),
  stations: [],
  hubs: [],
  station: null,
  near: [], // arrêts voisins
  payloads: new Map(), // id d'arrêt -> ponctualité
  dayType: null,
  from: null, // { line, next }
  to: null, // { stop, line, next }
  minute: null, // départ du premier trajet ; null : le prochain
  margin: null,
  editing: null, // étape rouverte à la main
};
let latest = 0; // seul le dernier chargement compte

const nameOf = (id) => state.names.get(id) ?? 'arrêt inconnu';
const lineOf = (id) => ({ name: state.lines.get(id)?.name ?? id, color: lineTone(state.lines.get(id)) });
const nounOf = (id) => (state.lines.get(id)?.mode === 'tram' ? 'tram' : 'bus');

function badge(id) {
  const line = lineOf(id);
  const node = el('span', { className: 'pas', textContent: line.name });
  node.style.background = line.color;
  return node;
}

// ---------- Données ----------

/** Lignes et sens mesurés à un arrêt pour le type de jour choisi, avec leur libellé. */
function seriesAt(stopId) {
  const payload = state.payloads.get(stopId);
  const all = (payload?.types?.[state.dayType] ?? [])
    .map((s) => ({ ...s, stop: stopId, parsed: s.departures.map((raw) => parseDeparture(raw, payload.dates)) }));
  for (const line of new Set(all.map((s) => s.line))) {
    const same = all.filter((s) => s.line === line);
    directionLabels(same, nameOf).forEach((label, i) => { same[i].label = label; });
  }
  return all.filter((s) => s.parsed.some((d) => d.hasStats));
}

const matches = (choice) => (s) => s.line === choice.line && s.next === choice.next;
const firstSeries = () => (state.from && seriesAt(state.station.id).find(matches(state.from))) || null;
const secondSeries = () => (state.to && seriesAt(state.to.stop).find(matches(state.to))) || null;
const changeTo = (series) => {
  const stop = [state.station, ...state.near].find((s) => s.id === series.stop);
  return changeMinutes(state.station, state.from?.line, stop, series.line);
};
/** Où se prend le second : rien à dire quand il passe au même endroit. */
const walkText = (stopId, change) => [
  stopId !== state.station.id && `à ${nameOf(stopId)}`,
  (stopId !== state.station.id || change > 1) && `${change} min à pied`,
].filter(Boolean).join(', ');

async function load(stop) {
  const response = await fetch(`/api/punctuality/${encodeURIComponent(stop.id)}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  state.payloads.set(stop.id, await response.json());
}

/** Charge l'arrêt, puis ses voisins ; un voisin en panne n'empêche pas de changer sur place. */
async function loadStation() {
  const turn = latest += 1;
  const { station } = state;
  showStatus('Chargement des passages…');
  try {
    await load(station);
  } catch {
    if (turn === latest) {
      showStatus(navigator.onLine === false ? 'Hors ligne : impossible de charger les passages.' : 'Impossible de charger les passages.', true);
    }
    return false;
  }
  await Promise.allSettled(state.near.map(load));
  if (turn !== latest) return false;
  showStatus('');
  const payload = state.payloads.get(station.id);
  // Le type de jour venu de l'adresse ou de l'arrêt d'avant peut ne pas être encore mesuré ici.
  if (!isMeasured(payload, state.dayType)) state.dayType = measuredDayType(payload, DAY_ORDER);
  return true;
}

function showStatus(message, retry = false) {
  const box = $('etat');
  box.hidden = !message;
  box.classList.toggle('erreur', retry);
  box.replaceChildren(message);
  if (!retry) return;
  const button = el('button', { type: 'button', className: 'reessayer', textContent: 'Réessayer' });
  button.addEventListener('click', () => (state.stations.length ? follow(loadStation()) : boot()));
  box.append(button);
}

async function follow(loading) {
  render();
  if (await loading) render();
}

// ---------- Étapes ----------

const ready = () => state.payloads.has(state.station?.id);

function openStep() {
  if (state.editing) return state.editing;
  if (!state.station) return 'stop';
  if (!ready()) return null;
  if (!firstSeries()) return 'from';
  return secondSeries() ? null : 'to';
}

const query = () => writeChoices({ stop: state.station?.name, from: state.from, to: state.to, minute: state.minute, dayType: state.dayType });

/** Une étape franchie compte comme une page : le bouton Retour y revient. Un simple réglage, non. */
function commit({ step = false } = {}) {
  const url = `?${query()}`;
  if (step) history.pushState(null, '', url);
  else history.replaceState(null, '', url);
  render();
  if (step) $('etapes').querySelector('.panneau')?.focus({ preventScroll: true });
}

function setStation(station, wanted = null) {
  state.station = station;
  state.near = nearbyStops(station, state.stations, wanted);
  setStop(station.name);
}

function chooseStation(station) {
  const same = station.id === state.station?.id;
  state.editing = null;
  if (!same) {
    setStation(station);
    Object.assign(state, { from: null, to: null, margin: null });
  }
  commit({ step: true });
  if (!same || !ready()) follow(loadStation());
}

function option(series, pressed, action) {
  const button = el('button', { type: 'button', className: 'option' }, badge(series.line),
    el('span', { textContent: series.label }));
  button.setAttribute('aria-pressed', String(pressed));
  button.addEventListener('click', action);
  return button;
}

const stopInput = el('input', { id: 'q', autocomplete: 'off', spellcheck: false, placeholder: 'Quel arrêt ?' });
for (const [name, value] of Object.entries({ role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'liste', 'aria-label': 'Arrêt où tu changes' })) {
  stopInput.setAttribute(name, value);
}
const stopList = el('ul', { id: 'liste', hidden: true });
stopList.setAttribute('role', 'listbox');
const search = createStopSearch({
  input: stopInput, list: stopList, badge, currentName: () => '', onPick: chooseStation,
});

const panels = {
  stop: () => [
    el('div', { className: 'champ' }, stopInput, stopList),
    el('div', { className: 'reperes' }, ...state.hubs.map((hub) => {
      const button = el('button', { type: 'button' }, hub.name);
      button.addEventListener('click', () => chooseStation(hub));
      return button;
    })),
  ],
  from: () => {
    const all = seriesAt(state.station.id);
    if (!all.length) return [el('p', { textContent: 'La TaM ne publie pas l’heure de passage réelle des lignes de cet arrêt.' })];
    return all.map((s) => option(s, Boolean(state.from && matches(state.from)(s)), () => {
      state.from = { line: s.line, next: s.next };
      if (state.to?.line === s.line) state.to = null;
      Object.assign(state, { editing: null, margin: null });
      commit({ step: true });
    }));
  },
  to: () => {
    const groups = [state.station, ...state.near].flatMap((stop) => {
      const series = seriesAt(stop.id).filter((s) => s.line !== state.from?.line
        // Une ligne déjà présente sur place ne se reprend pas à l'arrêt voisin.
        && (stop === state.station || !state.station.lines.includes(s.line)));
      const times = [...new Set(series.map(changeTo))].sort((a, b) => a - b);
      return times.map((change) => el('div', { className: 'groupe' },
        el('h3', { textContent: (stop === state.station ? 'Au même arrêt' : stop.name)
          + (stop !== state.station || change > 1 ? `, à ${change} min à pied` : '') }),
        ...series.filter((s) => changeTo(s) === change).map((s) => option(s, Boolean(state.to?.stop === s.stop && matches(state.to)(s)), () => {
          Object.assign(state, { to: { stop: s.stop, line: s.line, next: s.next }, editing: null, margin: null });
          commit({ step: true });
        }))));
    });
    return groups.length ? groups : [el('p', { textContent: 'Aucune autre ligne mesurée ici ni tout près.' })];
  },
};

function renderSteps() {
  const open = openStep();
  const first = firstSeries();
  const second = secondSeries();
  const described = (s, walk = '') => s && [badge(s.line), el('span', {}, s.label, walk && el('small', { textContent: walk }))];
  const steps = [
    ['stop', 'Tu changes à', state.station && [el('span', { textContent: state.station.name })], true],
    ['from', 'Tu arrives avec', described(first), ready()],
    ['to', 'Tu repars avec', described(second, second && walkText(second.stop, changeTo(second))), ready() && Boolean(first)],
  ];
  $('etapes').replaceChildren(...steps.map(([id, label, value, enabled]) => {
    const expanded = open === id;
    const button = el('button', { type: 'button', className: 'etape', disabled: !enabled },
      el('span', { className: 'quoi', textContent: label }),
      value && el('span', { className: 'choix-fait' }, ...value),
      value && el('span', { className: 'modifier', textContent: expanded ? 'Fermer' : 'Modifier' }));
    button.setAttribute('aria-expanded', String(expanded));
    button.addEventListener('click', () => {
      state.editing = expanded && value ? null : id;
      render();
      if (state.editing === 'stop') stopInput.focus();
    });
    const item = el('li', { className: expanded ? 'ouverte' : value ? 'faite' : '' }, button);
    if (expanded) {
      const panel = el('div', { className: 'panneau', tabIndex: -1 }, ...panels[id]());
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', label);
      item.append(panel);
    }
    return item;
  }));
  return open === null && first && second ? { first, second } : null;
}

// ---------- Résultat ----------

function track(name, a, b, kind, word, scale, lines) {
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
  const drawing = el('div', {}, bar, dot(a, lines[0]), dot(b, lines[1]));
  drawing.setAttribute('role', 'img');
  drawing.setAttribute('aria-label', `${formatMinute(a)} puis ${formatMinute(b)}`);
  return el('li', { className: kind }, el('span', { textContent: name }), drawing, el('span', { textContent: word }));
}

function timeBar(first, index) {
  const go = (i) => {
    state.minute = first.parsed[i].minute;
    state.margin = null;
    commit();
  };
  const arrow = (text, label, i) => {
    const button = el('button', { type: 'button', textContent: text, disabled: i < 0 || i >= first.parsed.length });
    button.setAttribute('aria-label', label);
    button.addEventListener('click', () => go(i));
    return button;
  };
  const now = el('button', { type: 'button', id: 'maintenant', textContent: 'Maintenant' });
  now.addEventListener('click', () => {
    Object.assign(state, { minute: null, margin: null });
    commit();
  });
  return el('div', { className: 'hero' },
    el('div', { className: 'de' }, 'Arrivée prévue', el('span', { textContent: formatMinute(first.parsed[index].minute) })),
    el('div', { className: 'fl' }, arrow('‹', 'Arrivée précédente', index - 1), now, arrow('›', 'Arrivée suivante', index + 1)));
}

const MIN_DAYS = 3;

function verdict(similar, margin, days, change) {
  const held = days.filter((d) => d.result !== 'missed').length;
  const own = days.length >= MIN_DAYS && el('p', {}, 'Ce changement précis a réussi ',
    el('b', { textContent: `${held} jour${held > 1 ? 's' : ''} sur ${days.length}` }), '.');
  const total = casesOf(similar);
  if (total < MIN_CASES) {
    return [el('p', { className: 'grand', textContent: 'Pas encore assez de passages relevés pour répondre.' }), own].filter(Boolean);
  }
  const part = shares(similar);
  const dots = el('div', { className: 'pastilles' });
  dots.setAttribute('aria-hidden', 'true');
  for (const kind of ['kept', 'saved', 'missed']) for (let i = 0; i < part[kind]; i += 1) dots.append(el('i', { className: kind }));
  return [
    el('p', { className: 'grand', textContent: chance(estimate(similar, days)) }),
    own,
    el('h3', { textContent: 'Les changements semblables, sur 100' }),
    dots,
    el('p', { className: 'legende' },
      el('span', { className: 'kept', textContent: `${part.kept} tenus` }),
      el('span', { className: 'saved', textContent: `${part.saved} sauvés par le retard du second` }),
      el('span', { className: 'missed', textContent: `${part.missed} ratés` })),
    el('p', { className: 'precision', textContent: `${total} changements relevés entre ces deux lignes, à toute heure, avec ${margin} min prévues à une minute près. On compte ${change} min pour changer.` }),
    own && el('p', { className: 'precision', textContent: 'L’estimation réunit les deux. Tant qu’il y a peu de jours, les changements semblables pèsent le plus lourd.' }),
  ].filter(Boolean);
}

function renderResult(found) {
  const box = $('resultat');
  box.hidden = !found;
  if (!found) return;
  const { first, second } = found;
  const change = changeTo(second);
  const index = state.minute === null
    ? nextDepartureIndex(first.parsed, Math.floor(serviceMinute(Date.now())))
    : nearestDepartureIndex(first.parsed, state.minute);
  const arrival = first.parsed[index];
  const options = nextChoices(second.parsed, arrival.minute, change);
  const chosen = options.find((o) => o.margin === state.margin) ?? options[0];
  const parts = [timeBar(first, index)];
  const lines = [lineOf(first.line), lineOf(second.line)];

  if (!chosen) {
    parts.push(el('p', { className: 'grand', textContent: `Aucun ${nounOf(second.line)} prévu dans le quart d’heure qui suit.` }));
  } else {
    const target = second.parsed[chosen.index];
    parts.push(el('h2', { textContent: `Le ${nounOf(second.line)} que tu vises` }), el('div', { className: 'departs' }, ...options.map((o) => {
      const button = el('button', { type: 'button' }, el('b', { textContent: formatMinute(second.parsed[o.index].minute) }), `${o.margin} min après`);
      button.setAttribute('aria-pressed', String(o === chosen));
      button.addEventListener('click', () => {
        state.margin = o.margin;
        commit();
      });
      return button;
    })));
    const counts = countByMargin(first.parsed, second.parsed, change);
    const observed = dayByDay(arrival, target, change);
    const answer = el('div', { className: 'bloc' }, ...verdict(similarCases(counts, chosen.margin), chosen.margin, observed, change));
    const following = second.parsed[chosen.index + 1];
    if (following && following.minute - target.minute <= 60) {
      answer.append(el('p', {}, 'Si tu le rates, le suivant est prévu à ', el('b', { textContent: formatMinute(following.minute) }),
        `, ${following.minute - target.minute} min plus tard.`));
    }
    parts.push(answer);

    const days = observed.slice(0, DAYS_SHOWN);
    if (days.length) {
      const times = [arrival.minute, target.minute, ...days.flatMap((d) => [d.arrival, d.departure])];
      const from = Math.min(...times);
      const span = Math.max(1, Math.max(...times) - from);
      const scale = (t) => 6 + (88 * (t - from)) / span;
      parts.push(el('h2', { textContent: 'Ce changement, jour par jour' }), el('ul', { className: 'jours' },
        track('Prévu', arrival.minute, target.minute, 'plan', `${chosen.margin} min`, scale, lines),
        ...days.map((d) => track(longDay(d.iso).split(' ').slice(0, 2).join(' '), d.arrival, d.departure, d.result, WORDS[d.result], scale, lines))));
    }
    const bars = [...counts.keys()].filter((m) => m <= BARS_TO_M).sort((a, b) => a - b)
      .map((m) => [m, similarCases(counts, m)]).filter(([, c]) => casesOf(c) >= MIN_CASES);
    if (bars.length > 1) {
      parts.push(el('h2', { textContent: 'Selon le temps prévu entre les deux' }), el('ul', { className: 'marges' }, ...bars.map(([margin, c]) => {
        const part = shares(c);
        const fill = el('i');
        fill.style.width = `${part.kept + part.saved}%`;
        return el('li', { className: margin === chosen.margin ? 'choisie' : '' }, el('span', { textContent: `${margin} min` }),
          el('div', {}, fill), el('span', { textContent: `${part.kept + part.saved} %` }));
      })));
    }
  }
  parts.push(tools(first, second));
  box.replaceChildren(...parts);
}

/** Type de jour, et trajet retour quand les deux lignes n'ont que deux sens. */
function tools(first, second) {
  const payload = state.payloads.get(state.station.id);
  const select = el('select', { id: 'type-jour' }, ...DAY_TYPES
    .filter((d) => isMeasured(payload, d.id))
    .map((d) => el('option', { value: d.id, textContent: d.label + (d.id === payload.today ? ' (aujourd’hui)' : ''), selected: d.id === state.dayType })));
  select.addEventListener('change', () => {
    Object.assign(state, { dayType: select.value, margin: null });
    commit();
  });
  const bar = el('div', { className: 'outils' }, el('label', {}, 'Type de jour', select));
  const arriving = opposite(seriesAt(second.stop), second);
  const leaving = opposite(seriesAt(state.station.id), first);
  if (arriving && leaving) {
    const back = el('button', { type: 'button', className: 'retour', textContent: 'Voir le trajet retour' });
    back.addEventListener('click', () => {
      const origin = state.station;
      const target = state.stations.find((s) => s.id === second.stop);
      if (target.id !== origin.id) setStation(target, origin.id);
      Object.assign(state, {
        from: { line: arriving.line, next: arriving.next },
        to: { stop: origin.id, line: leaving.line, next: leaving.next },
        margin: null,
      });
      commit({ step: true });
      scrollTo({ top: 0 });
      if (target.id !== origin.id) follow(loadStation());
    });
    bar.append(back);
  }
  return bar;
}

function render() {
  const box = $('resultat');
  const focused = box.contains(document.activeElement) ? [...box.querySelectorAll('button, select')].indexOf(document.activeElement) : -1;
  renderResult(renderSteps());
  // Le résultat est redessiné : sans cela, le clavier perdrait sa place.
  if (focused >= 0) box.querySelectorAll('button, select')[focused]?.focus({ preventScroll: true });
}

// ---------- Ouverture ----------

function findStation(name) {
  const key = normalizeSearch(name);
  return state.stations.find((s) => s.name === name) ?? state.stations.find((s) => s.key === key) ?? null;
}

/** Reprend les choix écrits dans l'adresse. */
function readAddress() {
  const asked = readChoices(location.search);
  const station = asked.stop ? findStation(asked.stop) : null;
  const before = state.station;
  if (station) setStation(station, asked.to?.stop);
  else state.station = null;
  Object.assign(state, {
    from: station && asked.from,
    to: station && asked.to,
    minute: asked.minute,
    dayType: DAY_ORDER.includes(asked.dayType) ? asked.dayType : station === before ? state.dayType : null,
    margin: null,
    editing: null,
  });
  // Un arrêt voisin imposé par l'adresse peut manquer, même si l'arrêt lui-même est déjà chargé.
  if (station && (!ready() || state.near.some((s) => !state.payloads.has(s.id)))) follow(loadStation());
  else render();
}

/** Arrêts où l'on change le plus : ceux qui réunissent le plus de lignes de tram, voisins compris. */
function findHubs() {
  const isTram = (id) => state.lines.get(id)?.mode === 'tram';
  const taken = new Set();
  return state.stations.filter((s) => s.tram)
    .map((stop) => {
      const near = nearbyStops(stop, state.stations);
      return { stop, near, trams: new Set([stop, ...near].flatMap((s) => s.lines).filter(isTram)).size, own: stop.lines.filter(isTram).length };
    })
    .filter((h) => h.own > 1)
    .sort((a, b) => b.trams - a.trams || b.own - a.own || b.stop.lines.length - a.stop.lines.length)
    .filter(({ stop, near }) => {
      if (taken.has(stop.id)) return false;
      [stop, ...near].forEach((s) => taken.add(s.id));
      return true;
    })
    .slice(0, HUBS)
    .map((h) => h.stop);
}

async function boot() {
  showStatus('Chargement du réseau…');
  try {
    const response = await fetch('/api/network');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const net = await response.json();
    state.lines = new Map(net.lines.map((line) => [line.id, line]));
    state.names = new Map(net.stops.map((stop) => [stop.id, stop.name]));
    state.stations = searchableStations(net);
  } catch {
    showStatus('Impossible de charger le réseau.', true);
    return;
  }
  showStatus('');
  search.setStations(state.stations);
  state.hubs = findHubs();
  // Retour depuis un autre onglet, sans changement d'arrêt : on retrouve ses choix.
  const kept = recall();
  if (kept.query && !kept.moved && !new URLSearchParams(location.search).has('de')) history.replaceState(null, '', `?${kept.query}`);
  else if (askedStop && !findStation(askedStop)) history.replaceState(null, '', location.pathname);
  readAddress();
}

addEventListener('popstate', readAddress);
addEventListener('online', () => {
  if (!state.stations.length) boot();
  else if (state.station && !ready()) follow(loadStation());
});
remember(() => ({ query: state.station ? query() : null }));
whenVisible(boot);
