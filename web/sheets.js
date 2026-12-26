// Fiches des rames et des arrêts : horaires, retards et affluence. Partagé par la carte et la maquette.

/** Ce qui se passe en ce moment ; chaque vue le met à jour avec ses données en direct. */
export const today = {
  events: [], // concerts, matchs et marchés du jour
  conditions: {}, // jour particulier et météo, en toutes lettres
  open: new Set(), // explications dépliées dans la fiche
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
  if (minutes < 1) return 'proche';
  return minutes < 60 ? `${minutes} min` : clock(seconds);
}

export function delayText(delay) {
  if (delay == null) return null;
  const minutes = Math.round(delay / 60);
  if (minutes >= 2) return el('small', { className: 'late' }, `${minutes} min de retard`);
  if (minutes <= -2) return el('small', { className: 'late' }, `${-minutes} min d’avance`);
  return el('small', { className: 'good' }, 'à l’heure');
}

const CROWDING = { low: ['faible', 1], medium: ['moyenne', 2], high: ['forte', 3] };

/** Jauge à trois barres ; le niveau est aussi écrit, pour ne pas dépendre de la couleur. */
export function crowdingGauge(level, detail) {
  if (!level) return null;
  const [text, count] = CROWDING[level];
  const bars = [1, 2, 3].map((i) => el('i', { className: i <= count ? 'on' : '' }));
  return el('span', { className: `crowding ${level}` }, ...bars, detail ? `${text} · ${detail}` : text);
}

// ---------- Explication de l'affluence ----------

/** [libellé, points écrits] pour chaque cause ; leur somme est l'indice d'affluence. */
function causes(why, lineId) {
  const events = today.events.filter((e) => e.lines.includes(lineId)).map((e) => e.title);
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
function remarks(why) {
  return [
    why.stops?.length && `Montés surtout à ${why.stops.map((s) => `${s.name} (${s.percent} %)`).join(', ')}`,
    why.refused && `Dont ${signed(why.refused)} à cause d’une rame précédente pleine`,
    why.changing && `Dont ${signed(why.changing)} descendus d’un tram qui ne va pas plus loin`,
    why.last && `Dernier tram ${since(why.last)}`,
    why.next && upcoming(why.next),
  ].filter(Boolean);
}

/** Un quai se remplit d'un coup quand un tram qui ne va pas plus loin y dépose ses voyageurs. */
function upcoming({ time, index, changing }) {
  const minutes = Math.max(0, Math.round((time - today.now()) / 60));
  const dropped = changing ? `, dont ${changing} descendus d’un tram qui ne va pas plus loin` : '';
  return `Indice prévu au prochain tram (${minutes} min) : ${index}${dropped}`;
}

function since(time) {
  const minutes = Math.floor((today.now() - time) / 60);
  return minutes < 1 ? 'à l’instant' : `il y a ${minutes} min`;
}

export function whyBlock(why, lineId) {
  const tram = why.length ? `rame de ${meters(why.length)} pleine` : 'rame pleine';
  const scale = `100 = ${why.stops ? tram : 'quai très chargé'}`;
  const rows = causes(why, lineId).map(([name, points]) =>
    el('div', {}, el('dt', {}, name), el('dd', {}, points)));
  return el('div', { className: 'why' },
    rows.length > 0 && el('dl', {}, ...rows),
    el('div', { className: 'total' }, 'Indice d’affluence', el('span', {}, why.traces ? '< 1' : String(why.index))),
    el('small', {}, scale),
    ...remarks(why).map((text) => el('small', {}, text)));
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
export function summary(why, lineId) {
  const main = Object.entries(why.causes)
    .sort(([, a], [, b]) => Math.abs(b) - Math.abs(a)).slice(0, 3);
  const parts = causes({ causes: Object.fromEntries(main) }, lineId).map(([name, points]) => `${name.toLowerCase()} ${points}`);
  return [`Indice ${why.index} sur 100`, parts.length > 1 && `surtout ${parts.join(', ')}`,
    ...remarks(why)].filter(Boolean).join(' · ');
}

/** Raison d'une affluence inhabituelle. */
export function eventNote({ title, venue, start, lasting }) {
  return el('p', { className: 'event' }, title,
    el('small', {}, lasting
      ? 'Aujourd’hui : affluence répartie sur la journée'
      : `${venue}, ${clock(start)} : affluence possible avant et après`));
}

/** Affluence de chaque quai de tram d'un arrêt ; `lines` : lignes par identifiant. */
function platformBlock(platforms, lines) {
  return el('div', { className: 'model' }, 'Affluence estimée sur les quais',
    ...platforms.map((p) => explained(`${p.line} ${p.stop}`, p.why, p.line,
      badge(lines.get(p.line)),
      el('span', { className: 'label' }, p.headsign),
      crowdingGauge(p.crowding))));
}

/** Prochain départ à un arrêt. */
function departureRow(departure, line) {
  const { headsign, crowding, length, time, delay } = departure;
  return el('li', {},
    badge(line),
    el('span', { className: 'label' }, headsign ?? line.longName,
      crowdingGauge(crowding, length && `rame de ${meters(length)}`)),
    el('span', { className: 'when' }, waiting(time), delayText(delay)));
}

export const note = (text) => el('p', { className: 'sub' }, text);

/** Fiche d'un arrêt : événements proches, affluence des quais et prochains départs. */
export function stopBlocks({ departures, platforms, events }, lines) {
  return [
    ...events.map(eventNote),
    platforms.length > 0 && platformBlock(platforms, lines),
    departures.length
      ? el('ul', { className: 'rows' }, ...departures.map((d) => departureRow(d, lines.get(d.line))))
      : note('Aucun départ annoncé prochainement.'),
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
