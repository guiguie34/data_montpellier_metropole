// Page d'un arrêt : les prochains passages en direct. Le reste de la page vient tout prêt du serveur.
import { everyVisible } from '../nav.js';
import { badge, bigWait, directions, el, following, note, punctuality, today } from '../sheets.js';

const REFRESH_MS = 30_000;
const MAX_ROWS = 8;

const section = document.querySelector('.live');
const box = document.getElementById('departures');
let lines; // chargées une seule fois

async function api(path) {
  const response = await fetch(`/api/${path}`);
  if (!response.ok) throw new Error(`${path} : ${response.status}`);
  const sent = Date.parse(response.headers.get('Date'));
  if (sent && !response.headers.has('X-Cached-At')) {
    const ahead = sent - Date.now();
    today.now = () => (Date.now() + ahead) / 1000; // une horloge déréglée ne fausse pas l'attente
  }
  return response.json();
}

async function refresh() {
  try {
    lines ??= new Map((await api('network')).lines.map((line) => [line.id, line]));
    const data = await api(`stops/${encodeURIComponent(section.dataset.stop)}/departures`);
    const rows = directions(data).rows
      .filter((row) => lines.get(row.line)?.mode === 'tram').slice(0, MAX_ROWS);
    box.replaceChildren(...(rows.length ? rows.map(row) : [note('Aucun départ annoncé prochainement.')]));
  } catch (error) {
    console.warn(error);
    box.replaceChildren(note('Prochains passages indisponibles pour le moment.'));
  }
}

function row({ line: id, name, departures }) {
  const line = lines.get(id);
  const [first] = departures;
  return el('div', { className: 'passage' },
    badge(line),
    el('span', {}, name ?? line.longName, punctuality(first)),
    el('span', { className: 'wait' }, bigWait(first.time), el('small', {}, following(departures))));
}

everyVisible(REFRESH_MS, refresh);
