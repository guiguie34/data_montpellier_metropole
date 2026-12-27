// Panneau latéral (et tiroir sur téléphone) : résumé du réseau, fiches véhicule, arrêt et infos trafic.
import { tramDrawing } from './drawings.js';
import {
  clock, delayText, el, eventNote, isBus, meters, note, refill, stopBlocks, today, whyBlock,
} from './sheets.js';

const LEVEL = { low: 'faible', medium: 'moyenne', high: 'forte' };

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
  const node = el('div', { className: 'legend' }, ...items.map(([label, cls]) => {
    const icon = el('span', { className: `lg-dot ${cls}` }, el('b', {}, sampleLine.name));
    icon.style.setProperty('--c', sampleLine.color);
    icon.style.setProperty('--k', sampleLine.textColor);
    icon.setAttribute('aria-hidden', 'true');
    return el('span', { className: 'lg-item' }, icon, label);
  }));
  node.setAttribute('aria-label', 'Légende : affluence faible, moyenne, forte');
  return node;
}

/** Bandeau affiché lorsqu'une ligne (tram ou bus) est isolée. */
function isolatedBlock(line, count, onRelease) {
  const bus = isBus(line);
  const noun = bus ? 'bus' : 'tram';
  const plural = count > 1 && !bus ? 'trams' : noun;
  const text = count
    ? `${count} ${plural} en direct`
    : `Aucun ${noun} en circulation`;
  return el('div', { className: 'isolated' },
    dot(line),
    el('div', { className: 'isolated-info' },
      el('p', { className: 'isolated-name' }, line.longName),
      el('p', { className: 'isolated-count' }, text)),
    closeButton(onRelease, `Ne plus filtrer sur la ligne ${line.name}`));
}

/** Vue sans sélection : les lignes de tram et bustram, légende et accès discret aux infos trafic. */
export function renderOverview({ lines, vehicles, alerts, selectedLine, onSelectLine, onOpenAlerts }) {
  const trams = [...lines.values()]
    .filter((l) => l.mode === 'tram')
    .sort((a, b) => a.id.localeCompare(b.id, 'fr', { numeric: true }));

  const buttons = trams.map((line) => {
    let total = 0;
    let count = 0;
    for (const v of vehicles.values()) {
      if (v.line === line.id && v.why?.index != null) {
        total += v.why.index;
        count += 1;
      }
    }
    const avg = count ? total / count : 0;
    const active = selectedLine === line.id;
    const button = el('button', {
      type: 'button',
      className: `line-btn${selectedLine && !active ? ' off' : ''}`,
      onclick: () => onSelectLine(active ? null : line.id),
    }, dot(line), bar(line.color, avg));
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', `Ligne ${line.name} : ${line.longName}`);
    return button;
  });

  const blocks = [];
  if (selectedLine && lines.has(selectedLine)) {
    const line = lines.get(selectedLine);
    let count = 0;
    for (const v of vehicles.values()) {
      if (v.line === selectedLine) count += 1;
    }
    blocks.push(isolatedBlock(line, count, () => onSelectLine(null)));
  }

  if (trams.length) {
    blocks.push(el('div', { className: 'tram-lines' }, ...buttons));
    const sample = (selectedLine && lines.get(selectedLine)?.mode === 'tram')
      ? lines.get(selectedLine)
      : (lines.get('1') ?? trams[0]);
    blocks.push(legendBlock(sample));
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

/** Fiche d'un véhicule : identité, retard, affluence, événements, prochains arrêts, puis la rame. */
export function renderVehicleSheet({ vehicle, line, officialLine, stops, stopsError, onClose }) {
  if (!vehicle || !line) {
    return [
      el('div', { className: 'sheet-head' }, el('h2', {}, 'Véhicule'), closeButton(onClose)),
      note('Ce véhicule n’est plus en circulation.'),
    ];
  }

  const blocks = [
    el('div', { className: 'sheet-head' },
      dot(line),
      el('h2', {}, vehicle.headsign ?? line.longName),
      closeButton(onClose)),
  ];

  const delay = delayText(vehicle.delay);
  if (delay) {
    delay.textContent = delay.textContent.replace(/^./, (c) => c.toUpperCase());
    blocks.push(el('p', { className: 'sheet-delay' }, delay));
  }

  if (vehicle.why) {
    const indexText = vehicle.why.traces ? 'indice < 1, plein à 100' : `indice ${vehicle.why.index}, plein à 100`;
    blocks.push(
      el('p', { className: 'af' },
        el('strong', {}, `Affluence ${LEVEL[vehicle.crowding] ?? 'inconnue'}`),
        el('small', {}, indexText)),
      bar(line.color, vehicle.why.index),
      detailsBlock('vehicle', 'Pourquoi ?', whyBlock(vehicle.why, line.id, isBus(officialLine))),
    );
  }

  for (const event of today.events) {
    if (event.active && event.lines.includes(line.id)) blocks.push(eventNote(event));
  }

  if (stopsError) {
    blocks.push(note(stopsError.status === 404
      ? 'Pas de prévision pour cette course.'
      : 'Prochains arrêts indisponibles pour le moment.'));
  } else if (stops) {
    blocks.push(stops.length
      ? el('ul', { className: 'rows' }, ...stops.map((stop) =>
        el('li', {},
          el('span', { className: 'label' }, stop.name),
          el('span', { className: 'when' }, clock(stop.time)))))
      : note('Fin de parcours.'));
  }

  const signal = vehicle.follower
    ? `Position estimée · signal de ${clock(vehicle.time)}`
    : `Position de ${clock(vehicle.time)}`;
  blocks.push(detailsBlock(
    'vehicle-info',
    isBus(officialLine) ? 'Le bus' : 'La rame',
    modelBlock(vehicle, officialLine),
    el('p', { className: 'signal-time' }, signal),
  ));

  return blocks;
}

/** Fiche d'un arrêt : nom, lignes, événements, affluence des quais et prochains départs. */
export function renderStopSheet({ stop, lines, data, error, onSelectLine, onClose }) {
  if (!stop) {
    return [
      el('div', { className: 'sheet-head' }, el('h2', {}, 'Arrêt'), closeButton(onClose)),
      note('Arrêt introuvable.'),
    ];
  }
  const badges = el('div', { className: 'badges' }, ...stop.lines.map((lineId) => {
    const line = lines.get(lineId);
    const button = el('button', {
      type: 'button',
      className: 'badge-hit',
      onclick: () => onSelectLine(lineId),
    }, dot(line));
    button.setAttribute('aria-label', `Afficher la ligne ${line.name}`);
    return button;
  }));
  const header = [
    el('div', { className: 'sheet-head' }, el('h2', {}, stop.name), closeButton(onClose)),
    badges,
  ];
  if (error) return [...header, note('Prochains départs indisponibles pour le moment.')];
  return [...header, ...stopBlocks(data, lines)];
}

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
