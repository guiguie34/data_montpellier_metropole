// Fiches des véhicules et des arrêts : horaires, retards et affluence. Partagé par la carte et la maquette.

/** Indique si la ligne circule avec des bus (bus classique ou bustram). */
export const isBus = (line) =>
  Boolean(line && (line.vehicle === 'bustram' || (line.mode != null && line.mode !== 'tram')));

/** Ce qui se passe en ce moment ; chaque vue le met à jour avec ses données en direct. */
export const today = {
  events: [], // concerts, matchs et marchés du jour
  conditions: {}, // jour particulier et météo, en toutes lettres
  open: new Set(), // explications dépliées dans la fiche
  line: null, // seule ligne affichée dans la fiche d'un arrêt
  now: () => Date.now() / 1000, // à l'heure du serveur
};

/** Crée un élément ; les textes passent par des nœuds texte, jamais par du HTML. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c));
  return node;
}

export function badge(line, tag = 'span') {
  const node = el(tag, { className: 'badge' }, line.name);
  node.style.background = line.color;
  node.style.color = line.textColor;
  return node;
}

export const clock = (seconds) =>
  new Date(seconds * 1000).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });

export function waiting(seconds) {
  const minutes = Math.floor((seconds - today.now()) / 60);
  if (minutes < 1) return '< 1 min';
  return minutes < 60 ? `${minutes} min` : clock(seconds);
}

export function delayText(delay) {
  if (delay == null) return null;
  const minutes = Math.round(delay / 60);
  if (minutes >= 2) return el('small', { className: 'late' }, `${minutes} min de retard`);
  if (minutes <= -2) return el('small', { className: 'late' }, `${-minutes} min d’avance`);
  return el('small', { className: 'good' }, 'à l’heure');
}

/** Ponctualité d'un départ ; un passage que la TaM ne détaille pas encore est signalé, sauf retard connu. */
export function punctuality({ delay, planned }) {
  const isOff = Math.abs(Math.round((delay ?? 0) / 60)) >= 2;
  return planned && !isOff ? el('small', { className: 'planned' }, 'horaire prévu') : delayText(delay);
}

const CROWDING = { low: ['faible', 1], medium: ['moyenne', 2], high: ['forte', 3] };

/** Jauge à trois barres ; le niveau est aussi écrit, pour ne pas dépendre de la couleur. */
export function crowdingGauge(level) {
  if (!level) return null;
  return el('span', { className: `crowding ${level}` }, ...bars(level), CROWDING[level][0]);
}

const bars = (level) => [1, 2, 3].map((i) => el('i', { className: i <= CROWDING[level][1] ? 'on' : '' }));

/** Jauge sans le niveau écrit, pour en tenir deux sur une ligne : « Rame ▮▯▯ ». */
function shortGauge(name, level) {
  if (!level) return null;
  const text = `${name} : affluence ${CROWDING[level][0]}`;
  const gauge = el('span', { className: `crowding short ${level}`, title: text }, name, ...bars(level));
  gauge.setAttribute('role', 'img');
  gauge.setAttribute('aria-label', text);
  return gauge;
}

// ---------- Explication de l'affluence ----------

/** [libellé, points écrits] pour chaque cause ; leur somme est l'indice d'affluence. */
function causes(why, lineId) {
  // Un match en cours n'amène personne : ne citer que ceux dont le public se déplace en ce moment.
  // S'il n'y en a aucun, les points viennent de voyageurs encore en route pour les autres.
  const nearby = today.events.filter((e) => e.lines.includes(lineId));
  const moving = nearby.filter((e) => e.active);
  const events = (moving.length ? moving : nearby).map((e) => e.title);
  const names = {
    work: 'Travail',
    study: 'Études',
    shopping: 'Achats',
    other: 'Loisirs et autres',
    day: today.conditions.day ?? 'Jour particulier',
    trains: 'Horaires des trains',
    weather: today.conditions.weather ?? 'Météo',
    events: events.length ? events.join(', ') : 'Événement',
  };
  // Les motifs de trajet tiennent compte de la date ; les autres causes s'y ajoutent.
  const season = today.conditions.season ?? {};
  return Object.entries(why.causes).map(([key, count]) => {
    if (!(key in season)) return [names[key], signed(count)];
    const notable = Math.abs(season[key]) >= SEASON_SHOWN;
    return [names[key] + (notable ? ` (${signed(season[key])} % à cette date)` : ''), String(count)];
  });
}

const SEASON_SHOWN = 5; // en dessous, l'écart ne mérite pas d'être signalé

export const meters = (length) => `${length.toLocaleString('fr-FR')} m`;
const signed = (count) => (count < 0 ? `−${-count}` : `+${count}`);

/** Ce que les nombres ne disent pas : où l'on est monté, qui attend depuis longtemps. */
function remarks(why, bus = false) {
  const unit = bus ? 'bus' : 'tram';
  return [
    why.stops?.length && `Montés surtout à ${why.stops.map((s) => `${s.name} (${s.percent} %)`).join(', ')}`,
    why.refused && (bus
      ? `Dont ${signed(why.refused)} à cause d’un bus précédent plein`
      : `Dont ${signed(why.refused)} à cause d’une rame précédente pleine`),
    why.changing && `Dont ${signed(why.changing)} descendus d’un ${unit} qui ne va pas plus loin`,
    why.last && `Dernier ${unit} ${since(why.last)}`,
    why.next && upcoming(why.next, bus),
  ].filter(Boolean);
}

/** Un quai se remplit d'un coup quand un véhicule qui ne va pas plus loin y dépose ses voyageurs. */
function upcoming({ time, index, changing }, bus = false) {
  const unit = bus ? 'bus' : 'tram';
  const minutes = Math.max(0, Math.round((time - today.now()) / 60));
  const dropped = changing ? `, dont ${changing} descendus d’un ${unit} qui ne va pas plus loin` : '';
  return `Indice prévu au prochain ${unit} (${minutes} min) : ${index}${dropped}`;
}

function since(time) {
  const minutes = Math.floor((today.now() - time) / 60);
  return minutes < 1 ? 'à l’instant' : `il y a ${minutes} min`;
}

export function whyBlock(why, lineId, bus = isBus(lineId)) {
  const id = lineId?.id ?? lineId;
  const full = bus
    ? (why.length ? `bus de ${meters(why.length)} plein` : 'bus plein')
    : (why.length ? `rame de ${meters(why.length)} pleine` : 'rame pleine');
  const scale = `100 = ${why.stops ? full : 'quai très chargé'}`;
  const rows = causes(why, id).map(([name, points]) =>
    el('div', {}, el('dt', {}, name), el('dd', {}, points)));
  return el('div', { className: 'why' },
    rows.length > 0 && el('dl', {}, ...rows),
    el('div', { className: 'total' }, 'Indice d’affluence', el('span', {}, why.traces ? '< 1' : String(why.index))),
    el('small', {}, scale),
    ...remarks(why, bus).map((text) => el('small', {}, text)));
}

/** Ligne d'affluence de la fiche, qui se déplie ; reste ouverte d'une mise à jour à l'autre. */
export function explained(key, why, lineId, ...summary) {
  const details = el('details', { className: 'explained', open: today.open.has(key) },
    el('summary', {}, ...summary), whyBlock(why, lineId));
  details.dataset.key = key;
  details.ontoggle = () => today.open[details.open ? 'add' : 'delete'](key);
  return details;
}

/** L'explication d'un quai sur une ligne, réduite à l'essentiel : un arrêt peut en avoir huit. */
export function summary(why, lineId, bus = isBus(lineId)) {
  const id = lineId?.id ?? lineId;
  const main = Object.entries(why.causes)
    .sort(([, a], [, b]) => Math.abs(b) - Math.abs(a)).slice(0, 3);
  const parts = causes({ causes: Object.fromEntries(main) }, id).map(([name, points]) => `${name.toLowerCase()} ${points}`);
  return [`Indice ${why.index} sur 100`, parts.length > 1 && `surtout ${parts.join(', ')}`,
    ...remarks(why, bus)].filter(Boolean).join(' · ');
}

/** Raison d'une affluence inhabituelle. */
export function eventNote({ title, venue, start, lasting }) {
  return el('p', { className: 'event' }, title,
    el('small', {}, lasting
      ? 'Aujourd’hui : affluence répartie sur la journée'
      : `${venue}, ${clock(start)} : affluence possible avant et après`));
}

/** Affluence d'un quai, avec son explication dépliable ; `place` : un quai peut figurer sous deux destinations. */
function platformRow(place, p, line, ...label) {
  return explained(`${place} ${p.line} ${p.stop}`, p.why, line ?? p.line, ...label, crowdingGauge(p.crowding));
}

/** Destination d'un départ : le vrai nom du terminus, et le sens si la ligne y finit dans les deux. */
const destination = ({ terminus, way, headsign }) => (terminus ? terminus + (way ? ` sens\u00a0${way}` : '') : headsign);

/** Départs regroupés par ligne et terminus, avec les quais correspondants ; `others` : quais sans départ annoncé. */
export function directions({ departures, platforms }) {
  const groups = new Map();
  for (const departure of departures) {
    const name = destination(departure);
    const key = `${departure.line} ${name ?? ''}`;
    if (!groups.has(key)) groups.set(key, { key, line: departure.line, name, departures: [] });
    groups.get(key).departures.push(departure);
  }
  const rows = [...groups.values()].sort((a, b) => a.departures[0].time - b.departures[0].time);
  const used = new Set();
  for (const row of rows) {
    // Un même quai peut servir plusieurs destinations : « Juvignac / Mosson ».
    const quays = new Set(row.departures.map((d) => d.stop));
    row.platforms = platforms.filter((p) => p.line === row.line && quays.has(p.stop));
    row.platforms.forEach((p) => used.add(p));
  }
  return { rows, others: platforms.filter((p) => !used.has(p)) };
}

/** Départs suivants, en une courte ligne : « puis 11, 20 min », ou « puis à 22:55 » à plus d'une heure. */
export function following(departures) {
  const next = departures.slice(1, 3).map((d) => waiting(d.time));
  if (!next.length) return null;
  const soon = next.filter((text) => text.endsWith(' min'));
  return soon.length ? `puis ${soon.join(', ').replaceAll(' min', '')} min` : `puis à ${next[0]}`;
}

/** Attente en gros chiffres ; au-delà d'une heure, l'heure de passage. */
export function bigWait(time) {
  const text = waiting(time);
  const minutes = text.match(/^(.+) min$/);
  return minutes
    ? el('b', { className: 'big' }, minutes[1], el('small', {}, ' min'))
    : el('b', { className: 'big' }, text);
}

/** Une destination : le prochain départ en gros ; déplié, tous les départs et le quai. */
function directionRow({ key, line: lineId, name, departures, platforms }, line, onSelectLine) {
  const [first] = departures;
  // Deux quais pour une même destination : le plus chargé des deux.
  const quay = platforms.map((p) => p.crowding).sort((a, b) => CROWDING[b][1] - CROWDING[a][1])[0];
  const onTime = !first.planned && Math.abs(Math.round((first.delay ?? 0) / 60)) < 2;
  const id = `direction ${key}`;
  const details = el('details', { className: 'explained direction', open: today.open.has(id) },
    el('summary', {},
      badge(line),
      el('span', { className: 'label' }, name ?? line.longName,
        el('span', { className: 'state' },
          first.via && el('small', {}, first.via),
          shortGauge(isBus(line) ? 'Bus' : 'Rame', first.crowding), shortGauge('Quai', quay),
          !onTime && punctuality(first))),
      el('span', { className: 'when' }, bigWait(first.time), el('small', {}, following(departures)))),
    el('div', { className: 'direction-body' },
      el('ul', {}, ...departures.map(({ time, crowding, delay, via, planned }) =>
        el('li', {},
          el('span', { className: 'hour' }, clock(time)),
          el('span', { className: 'label' }, crowdingGauge(crowding), via && el('small', {}, via)),
          punctuality({ delay, planned })))),
      ...platforms.map((p) => platformRow(key, p, line, el('span', { className: 'label' }, 'Affluence du quai'))),
      line.mode !== 'tram' && el('p', { className: 'sub' }, 'Affluence non estimée pour les bus.'),
      onSelectLine && el('button', { type: 'button', className: 'line-link', onclick: () => onSelectLine(lineId) },
        `Voir la ligne ${line.name} sur la carte`)));
  details.dataset.key = id;
  details.ontoggle = () => today.open[details.open ? 'add' : 'delete'](id);
  return details;
}

export const note = (text) => el('p', { className: 'sub' }, text);

/** Lignes que la TaM ne publie pas en direct : leurs départs viennent des horaires, autant le dire. */
export function untrackedText(departures, lines) {
  const names = [...new Set(departures.filter((d) => d.untracked).map((d) => lines.get(d.line)?.name))].filter(Boolean);
  if (!names.length) return null;
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} et ${names.at(-1)}` : names[0];
  return `Pas de suivi en direct pour ${names.length > 1 ? 'les lignes' : 'la ligne'} ${list} : ce sont les horaires prévus.`;
}

/** Départs et quais d'un seul endroit ; `also` : passages suivants d'un même véhicule, ailleurs dans l'arrêt. */
export function atPlace({ departures, platforms }, { quays }) {
  const here = ({ stop }) => quays.includes(stop);
  return {
    departures: departures
      .flatMap(({ also, ...first }) => [first, ...(also ?? []).map((later) => ({ ...first, ...later }))])
      .filter((d) => here(d) && d.time >= today.now())
      .sort((a, b) => a.time - b.time),
    platforms: platforms.filter(here),
  };
}

const placeHead = ({ lines: served, away }, lines) => el('h3', {},
  away != null && el('span', {}, away < 1 ? 'Arrêt choisi' : `À ${Math.round(away / 10) * 10} m`),
  ...served.map((id) => badge(lines.get(id))));

/**
 * Fiche d'un arrêt : événements proches, filtre par ligne, puis une ligne par destination.
 * `places` : endroits de l'arrêt dont les lignes diffèrent, dans l'ordre voulu ; chacun a ses départs.
 */
export function stopBlocks(data, lines, stopLines, onSelectLine, places = []) {
  const groups = places.length
    ? places.map((place, i) => {
      const { rows, others } = directions(atPlace(data, place));
      return { place, rows: rows.map((row) => ({ ...row, key: `${row.key} ${i}` })), others };
    })
    : [directions(data)];
  const body = el('div', { className: 'directions' });
  const choices = stopLines.length > 1 ? [null, ...stopLines] : [];
  const buttons = choices.map((id) => {
    const button = el('button', { type: 'button', className: 'choice', onclick: () => show(id) },
      id ? badge(lines.get(id)) : 'Toutes');
    button.setAttribute('aria-label', id ? `Seulement la ligne ${lines.get(id).name}` : 'Toutes les lignes');
    return button;
  });
  function show(only) {
    today.line = only;
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(choices[i] === only)));
    const shown = groups.filter(({ place }) => !only || !place || place.lines.includes(only));
    const wanted = ({ line }) => !only || line === only;
    const untracked = untrackedText(shown.flatMap(({ rows }) => rows.filter(wanted)).flatMap((row) => row.departures), lines);
    body.replaceChildren(...[
      untracked && el('p', { className: 'sub untracked' }, untracked),
      ...shown.flatMap((group) => groupBlocks(group, wanted)),
    ].filter(Boolean));
  }
  function groupBlocks({ place, rows, others }, wanted) {
    const kept = rows.filter(wanted);
    const quays = others.filter(wanted);
    const blocks = [
      ...kept.map((row) => directionRow(row, lines.get(row.line), onSelectLine)),
      !kept.length && note('Aucun départ annoncé prochainement.'),
      quays.length > 0 && el('div', { className: 'model' }, kept.length ? 'Autres quais' : 'Affluence estimée sur les quais',
        ...quays.map((p) => {
          const line = lines.get(p.line);
          return platformRow('autres', p, line, badge(line), el('span', { className: 'label' }, p.headsign));
        })),
    ];
    return place ? [el('section', { className: 'place' }, placeHead(place, lines), ...blocks)] : blocks;
  }
  show(choices.includes(today.line) ? today.line : null);
  return [
    ...data.events.map(eventNote),
    buttons.length > 0 && el('div', { className: 'choices' }, ...buttons),
    body,
  ].filter(Boolean);
}

/** Remplace le contenu d'une fiche sans perdre le focus posé sur une explication. */
export function refill(node, ...content) {
  const focused = document.activeElement?.closest('.explained')?.dataset.key;
  node.replaceChildren(...content);
  if (!focused) return;
  [...node.querySelectorAll('.explained')].find((d) => d.dataset.key === focused)
    ?.querySelector('summary').focus({ preventScroll: true });
}
