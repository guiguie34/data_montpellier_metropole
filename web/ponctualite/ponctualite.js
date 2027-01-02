// Page « Ponctualité » : horaires habituels réels des trams et des bus par arrêt et type de jour.

import { serviceHour } from '../clock.js';
import { askedStop, pageShown, recall, remember, setStop, whenVisible } from '../nav.js';
import { renderWait } from './attente.js';
import { createRenderer } from './canvas.js';
import { renderConnection } from './correspondance.js';
import { el } from './dom.js';
import {
  DAY_TYPES,
  DAY_TYPE_MAP,
  chooseDefaultDayType,
  describeDeparture,
  directionLabels,
  formatDelayTag,
  formatMinute,
  formatObservedDate,
  lineTone,
  nearestDepartureIndex,
  nextDepartureIndex,
  normalizeSearch,
  parseDeparture,
  typicalMinute,
} from './format.js';

const $ = (id) => document.getElementById(id);
const SEARCH_BADGES = 5; // au-delà, seulement le nombre de lignes restantes
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const kept = recall();

const state = {
  lines: new Map(), // id -> line
  names: new Map(), // id d'arrêt -> nom
  stations: [], // arrêts, ceux du tram d'abord
  station: null,
  payload: null, // réponse de /api/punctuality/{station_id}
  dayType: null,
  lineId: null,
  next: null, // prochain arrêt : c'est lui qui donne le sens
  termini: [],
  departures: [],
  index: 0,
  observed: null, // jour touché dans le nuage ; par défaut, le dernier relevé
  second: { key: null, margin: null }, // ligne suivante du simulateur de correspondance
  others: [], // autres lignes de l'arrêt ce type de jour
  searchActive: 0,
  searchMatches: [],
  controller: null,
};

let renderer;

const vehicleNoun = () => (state.lines.get(state.lineId)?.mode === 'tram' ? 'tram' : 'bus');
const stationName = (id) => state.names.get(id) ?? 'arrêt inconnu';

function makeBadge(lineId) {
  const line = state.lines.get(lineId);
  const badge = el('span', { className: 'pas', textContent: line?.name ?? lineId });
  badge.style.background = lineTone(line);
  return badge;
}

function showStatus(message, { retry = false, error = false } = {}) {
  const box = $('etat');
  box.hidden = !message;
  box.classList.toggle('erreur', error);
  box.replaceChildren();
  if (!message) return;
  box.append(el('span', { textContent: message }));
  if (retry) {
    const btn = el('button', { type: 'button', className: 'reessayer', textContent: 'Réessayer' });
    btn.addEventListener('click', () => {
      if (state.station) loadStation(state.station);
      else boot();
    });
    box.append(btn);
  }
}

function setContentVisible(visible) {
  $('contenu').hidden = !visible;
}

/** Heure à garder en changeant de choix, ou null pour suivre l'heure actuelle. */
function currentTargetMinute() {
  if (state.departures[state.index]) return state.departures[state.index].minute;
  if (!kept.moved && typeof kept.minute === 'number') return kept.minute;
  return null;
}

// ---------- Recherche d'arrêt ----------

function closeSearch() {
  $('liste').hidden = true;
  $('q').setAttribute('aria-expanded', 'false');
}

function updateSearchSelection() {
  const items = $('liste').querySelectorAll('li[data-id]');
  items.forEach((item, idx) => item.setAttribute('aria-selected', String(idx === state.searchActive)));
  items[state.searchActive]?.scrollIntoView({ block: 'nearest' });
}

function renderSearch() {
  const query = normalizeSearch($('q').value);
  const matches = state.stations
    .filter((s) => !query || s.key.includes(query))
    .sort((a, b) => Number(b.key.startsWith(query)) - Number(a.key.startsWith(query))
      || Number(b.tram) - Number(a.tram) || a.name.localeCompare(b.name, 'fr'))
    .slice(0, 40);
  state.searchMatches = matches;
  state.searchActive = 0;

  if (!matches.length) {
    $('liste').replaceChildren(el('li', { className: 'vide', textContent: 'Aucun arrêt trouvé' }));
  } else {
    $('liste').replaceChildren(...matches.map((station, idx) => {
      const badges = el('span', { className: 'badges' }, ...station.lines.slice(0, SEARCH_BADGES).map(makeBadge),
        station.lines.length > SEARCH_BADGES && `+${station.lines.length - SEARCH_BADGES}`);
      const item = el('li', { role: 'option' }, el('span', { textContent: station.name }), badges);
      item.dataset.id = station.id;
      item.setAttribute('aria-selected', String(idx === 0));
      item.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        $('q').blur();
        selectStation(station);
      });
      return item;
    }));
  }
  $('liste').hidden = false;
  $('q').setAttribute('aria-expanded', 'true');
}

// ---------- Rendu ligne / direction / type de jour / départ ----------

function seriesForDayType(dayType) {
  return state.payload?.types?.[dayType] ?? [];
}

function renderDayTypes() {
  const types = state.payload?.types ?? {};
  const today = state.payload?.today ?? null;
  const activeMeta = DAY_TYPE_MAP[state.dayType];
  const label = activeMeta?.label ?? state.payload?.today_label ?? 'Jour';

  $('jour-actif').textContent = label;
  $('jour-badge').hidden = !(today && state.dayType === today);

  const availableCount = DAY_TYPES.filter((d) => types[d.id]?.length).length;
  $('jour-toggle').textContent = $('jours-panel').hidden
    ? `Changer de jour (${availableCount}/10)`
    : 'Fermer';

  const groups = new Map();
  for (const item of DAY_TYPES) {
    if (!groups.has(item.group)) groups.set(item.group, []);
    groups.get(item.group).push(item);
  }

  const sections = [];
  for (const [groupName, items] of groups) {
    const row = el('div', { className: 'day-group' });
    row.append(el('span', { className: 'day-group-name', textContent: groupName }));
    const buttons = el('div', { className: 'day-buttons' });
    for (const item of items) {
      const hasData = Boolean(types[item.id]?.length);
      const btn = el('button', {
        type: 'button',
        className: 'day-opt',
        disabled: !hasData,
      });
      btn.setAttribute('aria-pressed', String(item.id === state.dayType));
      const title = item.period || item.label;
      btn.append(el('span', { className: 'day-opt-name', textContent: title }));
      if (item.id === today) {
        btn.append(el('span', { className: 'day-tag', textContent: 'aujourd’hui' }));
      } else if (!hasData) {
        btn.append(el('span', { className: 'day-reason', textContent: 'aucune donnée' }));
      }
      if (hasData) {
        btn.addEventListener('click', () => {
          state.dayType = item.id;
          $('jours-panel').hidden = true;
          $('jour-toggle').setAttribute('aria-expanded', 'false');
          applySelection(currentTargetMinute());
        });
      }
      buttons.append(btn);
    }
    row.append(buttons);
    sections.push(row);
  }
  $('jours-panel').replaceChildren(...sections);
}

function renderLinesAndDirections(series) {
  const lineIds = [...new Set(series.map((s) => s.line))];
  if (!lineIds.includes(state.lineId)) state.lineId = lineIds[0] ?? null;

  $('lignes').replaceChildren(...lineIds.map((id) => {
    const line = state.lines.get(id);
    const btn = el(
      'button',
      { type: 'button' },
      makeBadge(id),
      `Ligne ${line?.name ?? id}`,
    );
    btn.setAttribute('aria-pressed', String(id === state.lineId));
    btn.addEventListener('click', () => {
      state.lineId = id;
      state.next = null;
      applySelection(currentTargetMinute());
    });
    return btn;
  }));

  const dirs = series.filter((s) => s.line === state.lineId);
  if (!dirs.some((d) => d.next === state.next)) {
    state.next = dirs[0]?.next ?? null;
  }

  const labels = directionLabels(dirs, stationName);
  $('sens').replaceChildren(...dirs.map((dir, i) => {
    const btn = el('button', { type: 'button', textContent: labels[i] });
    btn.setAttribute('aria-pressed', String(dir.next === state.next));
    btn.addEventListener('click', () => {
      state.next = dir.next;
      applySelection(currentTargetMinute());
    });
    return btn;
  }));

  return dirs.find((d) => d.next === state.next) ?? null;
}

function renderDeparture(nextIndex, { resetCloud = false } = {}) {
  if (!state.departures.length) return;
  state.index = Math.max(0, Math.min(state.departures.length - 1, nextIndex));
  const dep = state.departures[state.index];
  const info = describeDeparture(dep);

  $('prevu').textContent = info.planned;
  // Utile seulement quand les départs de ce sens ne vont pas tous au même endroit.
  $('terminus').hidden = state.termini.length < 2;
  $('terminus').textContent = dep.terminus === null
    ? 'Terminus inconnu'
    : `Ce ${vehicleNoun()} va jusqu’à ${stationName(state.termini[dep.terminus])}`;
  if (info.trueTime !== null) {
    $('vrai').textContent = info.trueTime;
    $('vrai').hidden = false;
  } else {
    $('vrai').textContent = '';
    $('vrai').hidden = true;
  }

  $('dit').replaceChildren();
  if (info.lead) $('dit').append(el('b', { textContent: info.lead }));
  $('dit').append(info.rest);

  $('zone-nuage').hidden = !info.showCloud;
  $('b').hidden = true;

  $('av').disabled = state.index <= 0;
  $('ap').disabled = state.index >= state.departures.length - 1;

  const slider = $('jour');
  slider.setAttribute('aria-valuemin', '0');
  slider.setAttribute('aria-valuemax', String(state.departures.length - 1));
  slider.setAttribute('aria-valuenow', String(state.index));
  slider.setAttribute(
    'aria-valuetext',
    info.trueTime !== null
      ? `Prévu ${info.planned}, passe vers ${info.trueTime}`
      : `Prévu ${info.planned}, pas encore assez de jours observés`,
  );
  $('nuage').setAttribute('aria-label', info.plain);

  const color = lineTone(state.lines.get(state.lineId));
  const dates = dep.dates ?? [];
  const observed = dates.includes(state.observed) ? state.observed : dates.reduce((a, b) => (b > a ? b : a), '');
  renderWait($('attente'), { departures: state.departures, index: state.index, iso: observed, color, noun: vehicleNoun() });
  showConnection();
  renderer.update(
    {
      departures: state.departures,
      index: state.index,
      color,
      pickedIndex: $('attente').hidden ? -1 : dates.indexOf(observed),
      hoverIndex: null,
    },
    { reset: resetCloud },
  );
}

function showConnection() {
  const lineOf = (id) => ({ name: state.lines.get(id)?.name ?? id, color: lineTone(state.lines.get(id)) });
  renderConnection($('correspondance'), {
    first: { departures: state.departures, ...lineOf(state.lineId) },
    index: state.index,
    series: state.others,
    nameOf: stationName,
    lineOf,
    noun: vehicleNoun(),
    choice: state.second,
    choose: (choice) => {
      const focused = [...$('correspondance').querySelectorAll('button')].indexOf(document.activeElement);
      state.second = choice;
      showConnection();
      // Le bloc est redessiné : sans cela, le clavier perdrait sa place.
      if (focused >= 0) $('correspondance').querySelectorAll('button')[focused]?.focus({ preventScroll: true });
    },
  });
}

function applySelection(targetMinute, { resetCloud = false } = {}) {
  $('jours-wrap').hidden = !state.payload;
  renderDayTypes();
  const series = seriesForDayType(state.dayType);
  if (!series.length) {
    state.departures = [];
    setContentVisible(false);
    showStatus(Object.keys(state.payload?.types ?? {}).length
      ? 'Aucun départ enregistré pour cet arrêt sur ce type de jour.'
      : 'La TaM ne publie pas l’heure de passage réelle des bus à cet arrêt.');
    return;
  }

  const chosen = renderLinesAndDirections(series);
  const dates = state.payload?.dates ?? [];
  state.termini = chosen?.termini ?? [];
  state.departures = (chosen?.departures ?? []).map((raw) => parseDeparture(raw, dates));
  state.others = series.filter((s) => s.line !== state.lineId)
    .map((s) => ({ ...s, parsed: s.departures.map((raw) => parseDeparture(raw, dates)) }))
    .filter((s) => s.parsed.some((d) => d.hasStats));
  if (!state.departures.length) {
    setContentVisible(false);
    showStatus('Aucun départ disponible pour cette direction.');
    return;
  }

  showStatus('');
  setContentVisible(true);
  const idx = targetMinute === null
    ? nextDepartureIndex(state.departures, Math.floor(serviceHour(Date.now()) * 60))
    : nearestDepartureIndex(state.departures, targetMinute);
  renderDeparture(idx, { resetCloud });
}

// ---------- Chargement réseau et ponctualité ----------

async function loadStation(station, { preserveChoice = false } = {}) {
  state.station = station;
  $('q').value = station.name;
  setStop(station.name);

  state.controller?.abort();
  const controller = new AbortController();
  state.controller = controller;

  showStatus('Chargement des horaires habituels…');
  try {
    const response = await fetch(`/api/punctuality/${encodeURIComponent(station.id)}`, {
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    if (controller.signal.aborted) return;

    state.payload = payload;
    if (!preserveChoice || !state.dayType || !payload.types?.[state.dayType]?.length) {
      state.dayType = chooseDefaultDayType(payload);
    }
    const target = preserveChoice && typeof kept.minute === 'number' && !kept.moved
      ? kept.minute
      : currentTargetMinute();
    applySelection(target, { resetCloud: true });
  } catch (error) {
    if (error?.name === 'AbortError') return;
    $('jours-wrap').hidden = true;
    setContentVisible(false);
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    showStatus(
      offline
        ? 'Hors ligne : impossible de charger la ponctualité.'
        : 'Impossible de charger les données de ponctualité.',
      { retry: true, error: true },
    );
  }
}

function selectStation(station) {
  closeSearch();
  state.next = null;
  loadStation(station, { preserveChoice: false });
}

function pickInitialStation() {
  const candidates = [
    askedStop,
    !kept.moved ? kept.station : null,
    'Corum',
  ].filter(Boolean);

  for (const name of candidates) {
    const byId = state.stations.find((s) => s.id === name);
    if (byId) return byId;
    const key = normalizeSearch(name);
    const exact = state.stations.find((s) => s.key === key);
    if (exact) return exact;
    const partial = state.stations.find((s) => s.key.includes(key));
    if (partial) return partial;
  }
  return state.stations[0] ?? null;
}

// ---------- Interactions ----------

function wireEvents() {
  const q = $('q');
  q.addEventListener('focus', () => {
    q.value = '';
    renderSearch();
  });
  q.addEventListener('input', renderSearch);
  q.addEventListener('blur', () => {
    closeSearch();
    q.value = state.station?.name ?? '';
  });
  q.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && state.searchMatches[state.searchActive]) {
      event.preventDefault();
      const chosen = state.searchMatches[state.searchActive];
      q.blur();
      selectStation(chosen);
    } else if (event.key === 'Escape') {
      q.blur();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!state.searchMatches.length) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      state.searchActive = Math.max(0, Math.min(state.searchMatches.length - 1, state.searchActive + delta));
      updateSearchSelection();
    }
  });

  $('av').addEventListener('click', () => renderDeparture(state.index - 1));
  $('ap').addEventListener('click', () => renderDeparture(state.index + 1));

  $('maintenant').addEventListener('click', () => {
    const { today, types } = state.payload;
    if (types[today]?.length) state.dayType = today;
    applySelection(null);
  });

  $('jour-toggle').addEventListener('click', () => {
    const panel = $('jours-panel');
    panel.hidden = !panel.hidden;
    $('jour-toggle').setAttribute('aria-expanded', String(!panel.hidden));
    renderDayTypes();
  });

  // Infobulle d'un grain sur le nuage (vrai jour observé, sans innerHTML)
  const cloud = $('nuage');
  const tip = $('b');
  const hideTip = () => {
    renderer.update({ hoverIndex: null });
    tip.hidden = true;
  };
  // Le doigt est moins précis que la souris : il vise un grain de plus loin.
  const hitAt = (event) => renderer.hitTest(event.clientX, event.clientY, event.pointerType === 'mouse' ? 15 : 28);
  const showTip = (event) => {
    const hit = hitAt(event);
    renderer.update({ hoverIndex: hit ? hit.index : null });
    if (!hit) {
      tip.hidden = true;
      return;
    }
    const dep = state.departures[state.index];
    if (!dep) return;
    const passed = formatMinute(typicalMinute(dep.minute, hit.point.delaySec));
    tip.replaceChildren(
      `${formatObservedDate(hit.point.dateIso)} : `,
      el('b', { textContent: passed }),
      ` (${formatDelayTag(hit.point.delaySec)})`,
    );
    tip.hidden = false;
    const left = Math.max(0, Math.min(hit.rect.width - tip.offsetWidth, hit.point.x - tip.offsetWidth / 2));
    const top = Math.max(0, hit.point.y - tip.offsetHeight - 12);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };
  cloud.addEventListener('pointerdown', (event) => {
    const hit = hitAt(event);
    if (hit?.point.dateIso) {
      state.observed = hit.point.dateIso;
      renderDeparture(state.index);
    }
    showTip(event);
  });
  cloud.addEventListener('pointermove', showTip);
  // Sur un écran tactile, le doigt « quitte » le nuage dès qu'il se lève : l'infobulle reste jusqu'au toucher suivant.
  cloud.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') hideTip();
  });
  document.addEventListener('pointerdown', (event) => {
    if (event.target !== cloud && !tip.hidden) hideTip();
  });

  // Glisser et clavier sur la bande de la journée
  const day = $('jour');
  let dragging = false;
  const pickAt = (event) => {
    const target = renderer.minuteFromDayPointer(event.clientX);
    const idx = nearestDepartureIndex(state.departures, target);
    if (idx >= 0 && idx !== state.index) renderDeparture(idx);
  };
  day.addEventListener('pointerdown', (event) => {
    dragging = true;
    day.setPointerCapture(event.pointerId);
    pickAt(event);
  });
  day.addEventListener('pointermove', (event) => {
    if (dragging) pickAt(event);
  });
  day.addEventListener('pointerup', () => { dragging = false; });
  day.addEventListener('pointercancel', () => { dragging = false; });
  day.addEventListener('keydown', (event) => {
    const step = {
      ArrowRight: 1,
      ArrowUp: 1,
      ArrowLeft: -1,
      ArrowDown: -1,
      PageUp: 6,
      PageDown: -6,
      Home: -state.index,
      End: state.departures.length - 1 - state.index,
    }[event.key];
    if (step) {
      event.preventDefault();
      renderDeparture(state.index + step);
    }
  });

  const onVisibility = () => {
    if (pageShown()) renderer.requestDraw();
    else renderer.stop();
  };
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('prerenderingchange', onVisibility);
  window.addEventListener('resize', () => renderer.requestDraw());
  window.addEventListener('online', () => {
    if (!state.payload && state.station) loadStation(state.station);
    else if (!state.stations.length) boot();
  });

  remember(() => ({
    station: state.station?.name ?? null,
    line: state.lineId,
    next: state.next,
    dayType: state.dayType,
    minute: state.departures[state.index]?.minute ?? null,
  }));
}

async function boot() {
  showStatus('Chargement du réseau…');
  try {
    const response = await fetch('/api/network');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const net = await response.json();

    state.lines = new Map(net.lines.map((line) => [line.id, line]));
    state.names = new Map(net.stops.map((stop) => [stop.id, stop.name]));
    const tramIds = new Set(net.lines.filter((line) => line.mode === 'tram').map((line) => line.id));
    state.stations = net.stops
      .map((stop) => ({
        id: stop.id,
        name: stop.name,
        key: normalizeSearch(stop.name),
        lines: [...stop.lines].sort((a, b) => Number(tramIds.has(b)) - Number(tramIds.has(a))),
        tram: stop.lines.some((id) => tramIds.has(id)),
      }))
      .filter((stop) => stop.lines.length > 0)
      .sort((a, b) => Number(b.tram) - Number(a.tram) || a.name.localeCompare(b.name, 'fr'));

    if (!state.stations.length) {
      showStatus('Aucun arrêt disponible.', { error: true });
      return;
    }

    if (!kept.moved) {
      state.lineId = kept.line ?? null;
      state.next = kept.next ?? null;
      state.dayType = kept.dayType ?? null;
    }

    const initial = pickInitialStation();
    if (initial) await loadStation(initial, { preserveChoice: !kept.moved });
  } catch {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    showStatus(
      offline
        ? 'Hors ligne : impossible de charger le réseau.'
        : 'Impossible de charger le réseau.',
      { retry: true, error: true },
    );
  }
}

renderer = createRenderer({
  cloudCanvas: $('nuage'),
  dayCanvas: $('jour'),
  isVisible: pageShown,
  reducedMotion,
});
wireEvents();
whenVisible(() => {
  document.fonts?.load('560 20px Archivo').catch(() => {}).finally(() => renderer.requestDraw());
  boot();
});
