// Panneau latéral (et tiroir sur téléphone) : résumé du réseau, fiches véhicule, arrêt et infos trafic.
import { tramDrawing } from './drawings.js';
import {
  bigWait, clock, delayText, el, eventNote, isBus, meters, note, refill, stopBlocks, today, waiting, whyBlock,
} from './sheets.js';
import { buildThread } from './thread.js';

const LEVEL = { low: 'faible', medium: 'moyenne', high: 'forte' };
const ACCURACY_MIN_POINTS = 5;
const ACCURACY_LIMIT_M = 300;
const ACCURACY_GAP_S = 100;

/** Pastille ronde (ou pilule pour les noms longs de bus). */
export function dot(line) {
  const node = el('span', { className: 'dot' }, line.name);
  node.style.background = line.color;
  node.style.color = line.textColor;
  return node;
}

function bar(color, value) {
  const fill = el('i');
  fill.style.width = `${Math.max(0, Math.min(100, value))}%`;
  const track = el('span', { className: 'bar' }, fill);
  track.style.setProperty('--c', color);
  return track;
}

function closeButton(onClose, label = 'Fermer') {
  const button = el('button', { type: 'button', className: 'close', onclick: onClose }, '×');
  button.setAttribute('aria-label', label);
  return button;
}

function detailsBlock(key, label, ...children) {
  const details = el('details', { className: 'explained toggle-details', open: today.open.has(key) },
    el('summary', {}, label), ...children);
  details.dataset.key = key;
  details.ontoggle = () => today.open[details.open ? 'add' : 'delete'](key);
  return details;
}

/** Légende d'affluence en CSS : trois pastilles dont la lueur grandit avec l'affluence. */
function legendBlock(sampleLine) {
  const items = [
    ['Faible', 'lg-low'],
    ['Moyenne', 'lg-medium'],
    ['Forte', 'lg-high'],
  ];
  const scale = el('div', { className: 'legend' }, ...items.map(([label, cls]) => {
    const icon = el('span', { className: `lg-dot ${cls}` }, el('b', {}, sampleLine.name));
    icon.style.setProperty('--c', sampleLine.color);
    icon.style.setProperty('--k', sampleLine.textColor);
    icon.setAttribute('aria-hidden', 'true');
    return el('span', { className: 'lg-item' }, icon, label);
  }));
  return el('div', { className: 'help' },
    el('p', {}, 'Les jauges montrent l’affluence moyenne de chaque ligne. Sur la carte, plus le halo d’un tram est large, plus il y a de monde à bord.'),
    scale,
    el('p', {}, 'L’affluence est estimée, pas comptée. En retard : 2 minutes ou plus.'));
}

const LEVELS = ['low', 'medium', 'high'];
const NETWORK = { low: 'Réseau calme', medium: 'Réseau assez chargé', high: 'Réseau très chargé' };
const late = (vehicle) => Math.round((vehicle.delay ?? 0) / 60) >= 2;

/** Affluence et retards d'un groupe de véhicules ; `level` et `index` sont nuls si rien n'est estimé. */
export function summarize(vehicles) {
  const known = vehicles.filter((v) => v.why?.index != null && LEVELS.includes(v.crowding));
  const mean = (value) => known.reduce((sum, v) => sum + value(v), 0) / known.length;
  return {
    count: vehicles.length,
    late: vehicles.filter(late).length,
    level: known.length ? LEVELS[Math.round(mean((v) => LEVELS.indexOf(v.crowding)))] : null,
    index: known.length ? mean((v) => v.why.index) : null,
  };
}

/** « 28 véhicules · 13 en retard ». */
function trafficText({ count, late: delayed }, [one, many]) {
  if (!count) return [`Aucun ${one} en circulation`];
  return [`${count} ${count > 1 ? many : one} · `,
    delayed ? el('span', { className: 'late' }, `${delayed} en retard`) : 'aucun retard'];
}

/** Bandeau affiché lorsqu'une ligne (tram ou bus) est isolée. */
function isolatedBlock(line, summary, onRelease) {
  return el('div', { className: 'isolated' },
    dot(line),
    el('div', { className: 'isolated-info' },
      el('p', { className: 'isolated-name' }, line.longName),
      el('p', { className: 'isolated-count' }, ...trafficText(summary, isBus(line) ? ['bus', 'bus'] : ['tram', 'trams'])),
      pageLink(`ligne/${encodeURIComponent(line.id)}/`, 'Arrêts et horaires')),
    closeButton(onRelease, `Ne plus filtrer sur la ligne ${line.name}`));
}

/** Jauge d'une ligne : la pastille se remplit comme un verre. */
function gaugeButton(line, summary, selectedLine, onSelectLine) {
  const active = selectedLine === line.id;
  const level = LEVEL[summary.level];
  const fill = el('i');
  fill.style.height = `${summary.index == null ? 0 : Math.max(6, Math.min(100, summary.index))}%`;
  const gauge = el('span', { className: 'gauge' }, fill, el('b', {}, line.name));
  gauge.style.setProperty('--c', line.color);
  const button = el('button', {
    type: 'button',
    className: `line-btn${selectedLine && !active ? ' off' : ''}`,
    onclick: () => onSelectLine(active ? null : line.id),
  }, gauge, el('small', {}, level ?? '–'));
  button.setAttribute('aria-pressed', String(active));
  button.setAttribute('aria-label', `Ligne ${line.name}, ${line.longName} : ${
    summary.count ? `affluence ${level ?? 'non estimée'}` : 'aucun véhicule'}`);
  return button;
}

const threads = new WeakMap(); // le fil d'une ligne ne change pas : calculé une fois

const TITLE_PX = 20;
const LANE_PX = 24;
const FORK_PX = 24; // hauteur ajoutée par une fourche
const MARK_PX = 18;
// Un seul arrêt connu par ligne pour se situer : le premier de cette liste qu'elle dessert.
const LANDMARKS = new Map([
  ['Gare Saint-Roch', 'Gare Saint-Roch'],
  ['Gare Saint-Roch - République', 'Gare Saint-Roch'],
  ['Gambetta', 'Gambetta'],
]);

/**
 * Véhicules rangés par sens et nom de chaque sens. Sans cap connu, un véhicule suit ceux qui ont sa destination.
 * Une ligne en boucle a deux fois le même terminus : la TaM y écrit « Garcia Lorca A » et « Garcia Lorca B ».
 */
export function lanesOf(thread, vehicles) {
  const placed = vehicles.map((vehicle) =>
    ({ vehicle, ...thread.place(vehicle.shown ?? [vehicle.lon, vehicle.lat], vehicle.bearing) }));
  const wayOf = new Map(placed.filter((p) => p.forward != null).map((p) => [p.vehicle.headsign, p.forward]));
  for (const p of placed) p.forward ??= wayOf.get(p.vehicle.headsign) ?? null;

  const ends = (atStart) => [
    ...thread.branches.filter((b) => b.atStart === atStart).map((b) => b.name),
    atStart ? thread.startName : thread.endName,
  ].filter(Boolean);
  const loop = thread.startName && thread.startName === thread.endName;
  const letterOf = (forward) => placed.find((p) => p.forward === forward)?.vehicle.headsign?.match(/ ([AB])$/)?.[1];
  const title = (forward) => {
    if (loop) {
      const letter = letterOf(forward) ?? { A: 'B', B: 'A' }[letterOf(!forward)];
      return letter ? `Sens ${letter}` : `Vers ${thread.endName}`;
    }
    return ends(!forward).length ? `Vers ${ends(!forward).join(' ou ')}` : 'Autre sens';
  };
  return [true, false].map((forward) =>
    ({ forward, title: title(forward), vehicles: placed.filter((p) => p.forward === forward) }));
}

/** Fil d'une ligne de tram : une voie par sens, et ses véhicules en flèches à leur place entre les terminus. */
function threadBlock(line, officialLine, vehicles, stops) {
  const own = () => [...stops.values()].filter((s) => s.lines.includes(line.id));
  if (!threads.has(officialLine)) {
    const thread = buildThread(officialLine.paths, own());
    const known = own();
    const name = [...LANDMARKS.keys()].find((key) => known.some((s) => s.name === key));
    const stop = known.find((s) => s.name === name);
    threads.set(officialLine, thread && {
      ...thread, landmark: stop && { name: LANDMARKS.get(name), x: thread.place([stop.lon, stop.lat]).x },
    });
  }
  const thread = threads.get(officialLine);
  if (!thread) return null;

  const lanes = lanesOf(thread, vehicles);
  const laneHeight = LANE_PX + FORK_PX * (thread.rows - 1);
  const gap = thread.landmark ? MARK_PX : 4;
  const height = 2 * (TITLE_PX + laneHeight) + gap;
  const tops = [0, TITLE_PX + laneHeight + gap];
  const y = (lane, row) => tops[lane] + TITLE_PX + LANE_PX / 2 + FORK_PX * row;
  const svg = svgEl('svg', { class: 'rails', viewBox: `0 0 100 ${height}`, preserveAspectRatio: 'none' });
  const rail = (d, name = '') => svg.append(svgEl('path', { d, class: name, 'vector-effect': 'non-scaling-stroke' }));
  const put = (node, x, top) => {
    node.style.left = `${x * 100}%`;
    node.style.top = `${top}px`;
    return node;
  };
  const nodes = [];

  if (thread.landmark) {
    const { name, x } = thread.landmark;
    rail(`M${x * 100} ${y(0, 0)}V${y(1, 0)}`, 'guide');
    nodes.push(put(el('span', { className: 'thread-mark' }, name), x, tops[1] - gap));
  }
  lanes.forEach(({ forward, title, vehicles: running }, lane) => {
    rail(`M${thread.from * 100} ${y(lane, 0)}H${thread.to * 100}`);
    const heading = el('span', { className: `thread-title ${forward ? 'right' : 'left'}` },
      ...(forward ? [el('span', {}, title), el('b', {}, '→')] : [el('b', {}, '←'), el('span', {}, title)]));
    heading.style.top = `${tops[lane]}px`;
    nodes.push(heading);
    for (const { from, to, row, atStart, name } of thread.branches) {
      const bend = Math.min(5, Math.abs(to - from) * 50) * (atStart ? -1 : 1);
      rail(`M${from * 100} ${y(lane, 0)}L${from * 100 + bend} ${y(lane, row)}H${to * 100}`);
      const label = el('span', { className: `thread-branch ${atStart ? 'after' : 'before'}` }, name);
      nodes.push(put(label, from, y(lane, row)));
    }
    for (const { vehicle, x, row } of running) {
      const mark = el('i', { className: `${forward ? '' : 'back'}${late(vehicle) ? ' late' : ''}` });
      mark.style.setProperty('--glow', `${Math.round(((vehicle.why?.index ?? 0) / 100) * 22)}px`);
      const arrow = svgEl('svg', { viewBox: '0 0 20 16' });
      arrow.append(svgEl('path', { d: 'M4 2h7l6 6-6 6H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z' }));
      mark.append(arrow);
      nodes.push(put(mark, x, y(lane, row)));
    }
  });

  const box = el('div', { className: 'thread' }, svg, ...nodes);
  box.style.height = `${height}px`;
  box.style.setProperty('--c', line.color);
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', `Véhicules de la ligne ${line.name}. ${
    lanes.map(({ title, vehicles: running }) => `${title} : ${running.length}`).join(', ')}`);
  return box;
}

/** Vue sans sélection : état du réseau, une jauge par ligne de tram, et le fil de la ligne choisie. */
export function renderOverview({ lines, official, stops, vehicles, alerts, selectedLine, onSelectLine, onOpenAlerts }) {
  const trams = [...lines.values()]
    .filter((l) => l.mode === 'tram')
    .sort((a, b) => a.id.localeCompare(b.id, 'fr', { numeric: true }));
  const running = new Map(trams.map((line) => [line.id, []]));
  const selected = lines.get(selectedLine);
  if (selected && !running.has(selectedLine)) running.set(selectedLine, []);
  for (const vehicle of vehicles.values()) running.get(vehicle.line)?.push(vehicle);

  const blocks = [];
  if (selected) {
    const own = running.get(selectedLine);
    blocks.push(isolatedBlock(selected, summarize(own), () => onSelectLine(null)));
    if (selected.mode === 'tram' && own.length) {
      const thread = threadBlock(selected, official.get(selectedLine), own, stops);
      if (thread) blocks.push(thread);
    }
  } else if (trams.length) {
    const network = summarize(trams.flatMap((line) => running.get(line.id)));
    const help = legendBlock(lines.get('1') ?? trams[0]);
    help.hidden = !today.open.has('help');
    const toggle = el('button', { type: 'button', className: 'help-btn' }, '?');
    toggle.setAttribute('aria-label', 'Comprendre les jauges et les halos');
    toggle.setAttribute('aria-expanded', String(!help.hidden));
    toggle.onclick = () => {
      help.hidden = !help.hidden;
      today.open[help.hidden ? 'delete' : 'add']('help');
      toggle.setAttribute('aria-expanded', String(!help.hidden));
    };
    blocks.push(
      el('div', { className: 'network' },
        el('div', {},
          el('p', { className: 'network-state' }, NETWORK[network.level] ?? 'Trams et Bustram'),
          el('p', { className: 'network-count' }, ...trafficText(network, ['véhicule', 'véhicules']))),
        toggle),
      help);
  }

  if (trams.length) {
    blocks.push(el('div', { className: 'tram-lines' },
      ...trams.map((line) => gaugeButton(line, summarize(running.get(line.id)), selectedLine, onSelectLine))));
  }

  if (alerts.length) {
    const button = el('button', {
      type: 'button',
      className: 'alerts-link',
      onclick: onOpenAlerts,
    }, `Infos trafic (${alerts.length})`);
    blocks.push(button);
  }
  return blocks;
}

/** Modèle de la rame ou du bus, d'après son numéro de parc. */
function modelBlock({ id, model }, officialLine) {
  const number = `${isBus(officialLine) ? 'Bus' : 'Rame'} n° ${id}`;
  if (!model) return el('p', { className: 'model' }, number, el('small', {}, 'Modèle non répertorié'));
  const details = [
    number,
    model.energy,
    model.length && meters(model.length),
    { black: 'livrée noire', white: 'livrée blanche' }[model.livery],
    model.years && `série de ${model.years.replace('-', ' à ')}`,
  ];
  return el('div', { className: 'model' },
    tramDrawing(model.name, officialLine, model.livery),
    `${model.maker} ${model.name}`,
    el('small', {}, details.filter(Boolean).join(' · ')));
}

// Tracés des icônes, dans un carré de 16 : courbe apprise, horloge, antenne.
const ORIGINS = {
  learned: {
    label: 'Position apprise',
    icon: 'M2 13C6 13 6 4 14 4M2 13h.01M7 8.5h.01M14 4h.01',
    text: 'prolongé d’après les passages similaires des derniers jours.',
  },
  forecast: {
    label: 'Position estimée',
    icon: 'M8 2a6 6 0 1 0 0 12A6 6 0 1 0 8 2M8 5v3l2 1.5',
    text: 'prolongé d’après les horaires prévus.',
  },
  reported: {
    label: 'Position de la TaM',
    icon: 'M8 7v7M8 7h.01M5 10a4 4 0 0 1 0-6M11 10a4 4 0 0 0 0-6',
    text: 'affiché tel quel.',
  },
};

/** D'où vient la position affichée ; toutes partent du dernier relevé de la TaM. */
export function originOf({ follower, motion }) {
  if (!follower || motion?.held) return 'reported';
  return motion?.learned ? 'learned' : 'forecast';
}

function svgEl(tag, attributes = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function icon(path) {
  const svg = svgEl('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' });
  svg.append(svgEl('path', { d: path }));
  return svg;
}

/** Écart exprimé en toutes lettres pour l'infobulle et le tableau des relevés. */
export function accuracyErrorText(error) {
  if (Math.abs(error) < 1) return 'au bon endroit';
  return `${Math.round(Math.abs(error))} m trop ${error > 0 ? 'en avant' : 'en arrière'}`;
}

/** Moyenne réelle, coordonnées bornées à ±300 m et segments de courbe (coupés au-delà de 100 s). */
export function accuracyStats(rawPoints) {
  const valid = (rawPoints ?? []).filter(
    (p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]),
  );
  if (valid.length < ACCURACY_MIN_POINTS) return null;

  const average = Math.round(
    valid.reduce((sum, [, err]) => sum + Math.abs(err), 0) / valid.length,
  );
  const start = valid[0][0];
  const end = valid.at(-1)[0];
  const span = end - start;
  const minutes = Math.max(1, Math.round(span / 60));

  const points = valid.map(([time, error]) => {
    const clamped = Math.max(-ACCURACY_LIMIT_M, Math.min(ACCURACY_LIMIT_M, error));
    const overflow = error > ACCURACY_LIMIT_M ? 'high' : error < -ACCURACY_LIMIT_M ? 'low' : null;
    const x = span > 0 ? ((time - start) / span) * 100 : 100;
    const y = 50 - (clamped / ACCURACY_LIMIT_M) * 50;
    return { time, error, clamped, overflow, x, y };
  });

  const segments = [];
  for (const point of points) {
    const current = segments.at(-1);
    if (!current || point.time - current.at(-1).time > ACCURACY_GAP_S) {
      segments.push([point]);
    } else {
      current.push(point);
    }
  }

  return { average, minutes, start, end, points, segments };
}

/** Tracé SVG dans un repère 0..100 ; les points isolés sont affichés séparément. */
export function accuracyPath(segments) {
  return segments
    .filter((segment) => segment.length >= 2)
    .map((segment) => segment
      .map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
      .join(' '))
    .join(' ');
}

function accuracyPlot(stats) {
  const minLabel = stats.minutes === 1 ? '1 minute' : `${stats.minutes} minutes`;
  const meterLabel = stats.average > 1 ? `${stats.average} mètres` : `${stats.average} mètre`;

  const svg = svgEl('svg', {
    class: 'accuracy-svg',
    viewBox: '0 0 100 100',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  for (const [y, cls] of [[0, 'accuracy-grid'], [50, 'accuracy-zero'], [100, 'accuracy-grid']]) {
    svg.append(svgEl('line', {
      x1: 0, x2: 100, y1: y, y2: y, class: cls, 'vector-effect': 'non-scaling-stroke',
    }));
  }
  const d = accuracyPath(stats.segments);
  if (d) {
    svg.append(svgEl('path', {
      d, class: 'accuracy-curve', 'vector-effect': 'non-scaling-stroke',
    }));
  }

  const isolated = stats.segments
    .filter((segment) => segment.length === 1)
    .map(([point]) => {
      const mark = el('span', { className: 'accuracy-alone' });
      mark.style.left = `${point.x}%`;
      mark.style.top = `${point.y}%`;
      mark.setAttribute('aria-hidden', 'true');
      return mark;
    });

  const overflows = stats.points
    .filter((point) => point.overflow)
    .map((point) => {
      const tri = el('span', { className: `accuracy-out ${point.overflow}` });
      tri.style.left = `${point.x}%`;
      tri.setAttribute('aria-hidden', 'true');
      return tri;
    });

  const last = stats.points.at(-1);
  const guide = el('span', { className: 'accuracy-guide', hidden: true });
  guide.setAttribute('aria-hidden', 'true');
  const dotNode = el('span', { className: 'accuracy-dot' });
  dotNode.style.left = `${last.x}%`;
  dotNode.style.top = `${last.y}%`;
  dotNode.setAttribute('aria-hidden', 'true');
  const tip = el('div', { className: 'accuracy-tip', hidden: true });
  tip.setAttribute('aria-hidden', 'true');

  const canvas = el('div', { className: 'accuracy-canvas' },
    svg, ...isolated, ...overflows, guide, dotNode, tip);

  const showAt = (ev) => {
    const rect = canvas.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)) : 1;
    const targetX = ratio * 100;
    let best = stats.points[0];
    let bestDist = Math.abs(best.x - targetX);
    for (let i = 1; i < stats.points.length; i += 1) {
      const dist = Math.abs(stats.points[i].x - targetX);
      if (dist < bestDist) {
        best = stats.points[i];
        bestDist = dist;
      }
    }
    dotNode.style.left = `${best.x}%`;
    dotNode.style.top = `${best.y}%`;
    guide.style.left = `${best.x}%`;
    guide.hidden = false;
    tip.textContent = `${clock(best.time)} : ${accuracyErrorText(best.error)}`;
    tip.hidden = false;
    const half = tip.offsetWidth / 2;
    const px = (best.x / 100) * rect.width;
    const clamped = rect.width > 0 ? Math.min(Math.max(px, half), Math.max(half, rect.width - half)) : px;
    tip.style.left = `${clamped}px`;
  };
  const reset = () => {
    tip.hidden = true;
    guide.hidden = true;
    dotNode.style.left = `${last.x}%`;
    dotNode.style.top = `${last.y}%`;
  };
  canvas.onpointerdown = showAt;
  canvas.onpointermove = showAt;
  canvas.onpointercancel = reset;
  canvas.onpointerleave = (ev) => {
    if (ev.pointerType !== 'touch') reset();
  };

  const yAxis = el('div', { className: 'accuracy-yaxis' },
    el('span', { className: 'accuracy-tick top' }, '+300 m'),
    el('span', { className: 'accuracy-tick mid' }, '0'),
    el('span', { className: 'accuracy-tick bot' }, '−300 m'));
  yAxis.setAttribute('aria-hidden', 'true');

  const topCue = el('span', { className: 'accuracy-cue top' }, 'trop en avant ↑');
  topCue.setAttribute('aria-hidden', 'true');
  const botCue = el('span', { className: 'accuracy-cue bot' }, 'trop en arrière ↓');
  botCue.setAttribute('aria-hidden', 'true');
  const times = el('div', { className: 'accuracy-times' },
    el('span', {}, clock(stats.start)),
    el('span', {}, clock(stats.end)));
  times.setAttribute('aria-hidden', 'true');

  const plot = el('div', { className: 'accuracy-plot' }, topCue, yAxis, canvas, botCue, times);
  plot.setAttribute('role', 'img');
  plot.setAttribute('aria-label', `Écart en mètres sur ${minLabel}, moyenne ${meterLabel}`);
  return plot;
}

function accuracyTable(points) {
  const body = el('tbody', {}, ...[...points].reverse().map(({ time, error }) =>
    el('tr', {}, el('td', {}, clock(time)), el('td', {}, accuracyErrorText(error)))));
  const table = el('table', { className: 'accuracy-list' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Relevé'), el('th', {}, 'Écart'))),
    body);
  const details = detailsBlock('vehicle-accuracy-table', 'Voir les relevés',
    el('div', { className: 'accuracy-scroll' }, table));
  details.classList.add('accuracy-table');
  return details;
}

/** Courbe de l'écart entre position prévue et relevé suivant, ou patience s'il y a trop peu de relevés. */
function accuracyParts(stats) {
  if (!stats) {
    return [el('p', {}, 'Courbe de précision dans quelques minutes.')];
  }
  return [
    el('p', {}, `Écart avec les relevés suivants, sur ${stats.minutes} min.`),
    accuracyPlot(stats),
    accuracyTable(stats.points),
  ];
}

/** Bloc replié : d'où vient la position affichée et, si `points` est fourni, à quel point elle est juste. */
function positionBlock(vehicle, line, points) {
  const origin = ORIGINS[originOf(vehicle)];
  const stats = points && accuracyStats(points);
  const details = detailsBlock('vehicle-position', origin.label,
    el('p', {}, `Relevé TaM de ${clock(vehicle.time)}, ${origin.text}`),
    ...(points ? accuracyParts(stats) : []));
  details.classList.add('position');
  details.style.setProperty('--curve', line.color);
  const summaryNode = details.querySelector('summary');
  summaryNode.prepend(icon(origin.icon));
  if (stats) summaryNode.append(el('span', { className: 'accuracy-avg' }, `${stats.average} m d’écart`));
  return details;
}

const STOPS_SHOWN = 5;

function tile(label, ...children) {
  return el('div', { className: 'tile' }, el('small', {}, label), ...children);
}

function routeStop(stop, className = '') {
  const hour = clock(stop.time);
  const wait = waiting(stop.time);
  return el('li', { className },
    el('span', { className: 'label' }, stop.name),
    wait !== hour && el('small', {}, hour),
    el('b', {}, wait));
}

/** Parcours restant, façon plan de ligne ; au milieu, les arrêts lointains sont repliés. */
function routeBlock(stops, line) {
  const last = stops.at(-1);
  const hidden = stops.slice(STOPS_SHOWN, -1);
  const shown = hidden.length > 1 ? stops.slice(0, STOPS_SHOWN) : stops.slice(0, -1);
  const more = hidden.length > 1 && el('li', { className: 'more' },
    detailsBlock('vehicle-stops', `${hidden.length} autres arrêts`,
      el('ol', {}, ...hidden.map((stop) => routeStop(stop)))));
  const route = el('ol', { className: 'route' }, ...shown.map((stop) => routeStop(stop)), more, routeStop(last, 'end'));
  route.style.setProperty('--c', line.color);
  return route;
}

/** Fiche d'un véhicule : prochain arrêt et affluence, parcours restant, puis les explications. */
export function renderVehicleSheet({
  vehicle, line, officialLine, stops, accuracy, stopsError, onClose,
}) {
  if (!vehicle || !line) {
    return [
      el('div', { className: 'sheet-head' }, el('h2', {}, 'Véhicule'), closeButton(onClose)),
      note('Ce véhicule n’est plus en circulation.'),
    ];
  }

  const delay = delayText(vehicle.delay);
  if (delay) delay.textContent = delay.textContent.replace(/^./, (c) => c.toUpperCase());
  const blocks = [
    el('div', { className: 'sheet-head' },
      dot(line),
      el('div', { className: 'sheet-title' },
        el('h2', {}, vehicle.headsign ?? line.longName),
        el('p', { className: 'sheet-delay' }, delay, el('small', {}, `${delay ? ' · relevé' : 'Relevé'} de ${clock(vehicle.time)}`))),
      closeButton(onClose)),
  ];

  const { why } = vehicle;
  const tiles = [
    stops?.length && tile('Prochain arrêt', el('strong', {}, stops[0].name), bigWait(stops[0].time)),
    why && tile('Affluence estimée',
      el('strong', {}, (LEVEL[vehicle.crowding] ?? 'inconnue').replace(/^./, (c) => c.toUpperCase())),
      bar(line.color, why.index),
      el('small', {}, `${why.traces ? 'moins de 1' : why.index} sur 100`)),
  ].filter(Boolean);
  if (tiles.length) blocks.push(el('div', { className: 'tiles' }, ...tiles));

  for (const event of today.events) {
    if (event.active && event.lines.includes(line.id)) blocks.push(eventNote(event));
  }

  if (stopsError) {
    blocks.push(note(stopsError.status === 404
      ? 'Pas de prévision pour cette course.'
      : 'Prochains arrêts indisponibles pour le moment.'));
  } else if (stops) {
    blocks.push(stops.length ? routeBlock(stops, line) : note('Fin de parcours.'));
  }

  if (why) {
    blocks.push(detailsBlock('vehicle', 'Pourquoi cette affluence ?', whyBlock(why, line.id, isBus(officialLine))));
  }
  // Sans mouvement prévu (véhicule hors tracé), il n'y a rien à comparer.
  const comparable = !stopsError && (vehicle.motion || accuracy?.length);
  blocks.push(positionBlock(vehicle, line, comparable ? accuracy ?? [] : null));
  const info = detailsBlock(
    'vehicle-info',
    isBus(officialLine) ? 'Le bus' : 'La rame',
    modelBlock(vehicle, officialLine),
  );
  info.querySelector('summary').append(
    el('span', { className: 'aside' }, [vehicle.model?.name, `n° ${vehicle.id}`].filter(Boolean).join(' · ')));
  blocks.push(info);

  return blocks;
}

/** Fiche d'un arrêt : nom, événements, puis les prochains départs par destination. */
/** Endroits d'un arrêt, celui touché sur la carte en premier, puis les autres du plus proche au plus loin. */
export function splitPlaces(places, spot) {
  if (!places || !spot) return places ?? [];
  const away = ({ lat, lon }) =>
    Math.hypot((lon - spot.lon) * Math.cos((lat * Math.PI) / 180), lat - spot.lat) * 111_195;
  return places.map((place) => ({ ...place, away: away(place) })).sort((a, b) => a.away - b.away);
}

export function renderStopSheet({ stop, spot, lines, data, error, onSelectLine, onClose }) {
  if (!stop) {
    return [
      el('div', { className: 'sheet-head' }, el('h2', {}, 'Arrêt'), closeButton(onClose)),
      note('Arrêt introuvable.'),
    ];
  }
  const header = el('div', { className: 'sheet-head' }, el('h2', {}, stop.name), closeButton(onClose));
  if (error) return [header, note('Prochains départs indisponibles pour le moment.')];
  return [header, ...stopBlocks(data, lines, stop.lines, onSelectLine, splitPlaces(stop.places, spot)),
    pageLink(`arret/${encodeURIComponent(stop.id)}/`, 'Tous les horaires de cet arrêt')];
}

/** Page écrite par le serveur, qui remplace l'identifiant par le nom dans l'adresse. */
const pageLink = (href, text) => el('p', { className: 'page-link' }, el('a', { href }, text));

/** Fiche des infos trafic en cours. */
export function renderAlertsSheet({ alerts, lines, onClose }) {
  const day = (s) => new Date(s * 1000).toLocaleString('fr-FR', {
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
  const header = el('div', { className: 'sheet-head' }, el('h2', {}, 'Infos trafic'), closeButton(onClose));
  if (!alerts.length) return [header, note('Aucune perturbation signalée.')];
  return [
    header,
    el('ul', { className: 'rows' }, ...alerts.map((a) =>
      el('li', {},
        ...a.lines.filter((id) => lines.has(id)).map((id) => dot(lines.get(id))),
        el('span', { className: 'label' }, a.text,
          a.start && a.end ? el('small', {}, `Du ${day(a.start)} au ${day(a.end)}`) : null)))),
  ];
}

/** Monte le contenu dans le panneau sans perdre le focus ni le défilement lors d'une mise à jour silencieuse. */
export function mountPanel(node, content, { quiet = false, isSheet = false } = {}) {
  const scroll = quiet ? node.scrollTop : 0;
  node.classList.toggle('is-sheet', isSheet);
  refill(node, el('div', { className: quiet ? 'panel-in quiet' : 'panel-in' }, ...content));
  node.scrollTop = scroll;
}
