// Recherche d'un arrêt ou d'une ligne : filtre et ordre des résultats, sans DOM.
import { isBus } from './sheets.js';

const MAX_STOPS = 12;
const MAX_LINES = 6;

/** Texte comparable : sans accent, sans tiret ni apostrophe, en minuscules. */
export const normalize = (text) =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[-’']/g, ' ').toLowerCase();

/** « bus 13 », « tram odysseum » ou « bustram ». */
function matchesKind(line, query) {
  if (query.length >= 3 && 'bustram'.startsWith(query)) return line.vehicle === 'bustram';
  const match = query.match(/^(bustram|tram|bus)\s+(.+)$/);
  if (!match) return false;
  const [, kind, rest] = match;
  if (kind === 'bustram' && line.vehicle !== 'bustram') return false;
  if (kind === 'tram' && (line.mode !== 'tram' || isBus(line))) return false;
  if (kind === 'bus' && !isBus(line)) return false;
  return normalize(line.name) === rest || normalize(line.longName).includes(rest);
}

/** 2 : le nom commence ainsi ; 1 : un de ses mots ; 0 : au milieu d'un mot. */
function closeness(name, query) {
  if (name.startsWith(query)) return 2;
  return name.includes(` ${query}`) ? 1 : 0;
}

/**
 * Arrêts et lignes trouvés, les plus utiles d'abord ; `lines` : lignes par identifiant.
 * `linesFirst` : on a demandé une ligne (« 13 », « ligne 1 », « bus 15 »), pas un arrêt.
 */
export function find(text, lines, stops) {
  const asked = normalize(text.trim());
  const query = asked.replace(/^ligne\s+/, '');
  if (!query) return null;
  const exact = (line) => normalize(line.name) === query || matchesKind(line, query);
  const foundLines = [...lines.values()]
    .filter((line) => exact(line) || normalize(line.longName).includes(query))
    .sort((a, b) => exact(b) - exact(a));
  const hasTram = (stop) => stop.lines.some((id) => lines.get(id)?.mode === 'tram');
  const foundStops = [...stops.values()]
    .map((stop) => ({ stop, name: normalize(stop.name) }))
    .filter(({ name }) => name.includes(query))
    .sort((a, b) =>
      closeness(b.name, query) - closeness(a.name, query)
      || hasTram(b.stop) - hasTram(a.stop)
      || a.stop.name.localeCompare(b.stop.name, 'fr'))
    .map(({ stop }) => stop);
  return {
    query,
    lines: foundLines.slice(0, MAX_LINES),
    stops: foundStops.slice(0, MAX_STOPS),
    linesFirst: asked !== query || foundLines.some(exact),
  };
}

/** [avant, trouvé, après] pour mettre en gras ce qui a été tapé. */
export function split(name, query) {
  const plain = normalize(name);
  const start = plain.indexOf(query);
  // Un caractère décomposé autrement décalerait le gras : mieux vaut s'en passer.
  if (start < 0 || plain.length !== name.length) return [name, '', ''];
  return [name.slice(0, start), name.slice(start, start + query.length), name.slice(start + query.length)];
}
