// Recherche d'un arrêt par son nom : champ et liste, au clavier comme au doigt.

import { el } from './dom.js';
import { normalizeSearch } from './format.js';

const MAX_BADGES = 5; // au-delà, seulement le nombre de lignes restantes
const MAX_MATCHES = 40;

/** Arrêts de /api/network prêts pour la recherche, ceux du tram d'abord. */
export function searchableStations(net) {
  const tramIds = new Set(net.lines.filter((line) => line.mode === 'tram').map((line) => line.id));
  return net.stops
    .map((stop) => ({
      ...stop,
      key: normalizeSearch(stop.name),
      lines: [...stop.lines].sort((a, b) => Number(tramIds.has(b)) - Number(tramIds.has(a))),
      tram: stop.lines.some((id) => tramIds.has(id)),
    }))
    .filter((stop) => stop.lines.length > 0)
    .sort((a, b) => Number(b.tram) - Number(a.tram) || a.name.localeCompare(b.name, 'fr'));
}

export function createStopSearch({ input, list, badge, currentName, onPick }) {
  let stations = [];
  let matches = [];
  let active = 0;

  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  };
  const pick = (station) => {
    input.blur();
    onPick(station);
  };
  const mark = () => {
    const items = list.querySelectorAll('li[data-id]');
    items.forEach((item, i) => item.setAttribute('aria-selected', String(i === active)));
    items[active]?.scrollIntoView({ block: 'nearest' });
  };
  const render = () => {
    const query = normalizeSearch(input.value);
    matches = stations
      .filter((s) => !query || s.key.includes(query))
      .sort((a, b) => Number(b.key.startsWith(query)) - Number(a.key.startsWith(query))
        || Number(b.tram) - Number(a.tram) || a.name.localeCompare(b.name, 'fr'))
      .slice(0, MAX_MATCHES);
    active = 0;
    list.replaceChildren(...(matches.length ? matches.map((station, i) => {
      const badges = el('span', { className: 'badges' }, ...station.lines.slice(0, MAX_BADGES).map(badge),
        station.lines.length > MAX_BADGES && `+${station.lines.length - MAX_BADGES}`);
      const item = el('li', { role: 'option' }, el('span', { textContent: station.name }), badges);
      item.dataset.id = station.id;
      item.setAttribute('aria-selected', String(i === 0));
      // Un clic et non un appui : au doigt, faire défiler la liste ne doit rien choisir.
      item.addEventListener('pointerdown', (event) => event.preventDefault());
      item.addEventListener('click', () => pick(station));
      return item;
    }) : [el('li', { className: 'vide', textContent: 'Aucun arrêt trouvé' })]));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };

  input.addEventListener('focus', () => {
    input.value = '';
    render();
  });
  input.addEventListener('input', render);
  input.addEventListener('blur', () => {
    close();
    input.value = currentName();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && matches[active]) {
      event.preventDefault();
      pick(matches[active]);
    } else if (event.key === 'Escape') {
      input.blur();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!matches.length) return;
      active = Math.max(0, Math.min(matches.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)));
      mark();
    }
  });
  return { setStations(next) { stations = next; } };
}
