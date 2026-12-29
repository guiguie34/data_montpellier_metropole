// Les voies de tram et les rues des bus : chaque point a son propre temps, qui progresse d'un arrêt au suivant. La voie
// passe donc exactement par ses arrêts, sans dépendre de la grille qui déforme le reste de la ville.
import { WALK } from './journeys.js';

const POINT_M = 40;
const STOP_REACH_M = 120;

export class Track {
  /** `path` : tracé en mètres ; `served` : numéros des arrêts de la ligne. */
  constructor(line, path, stations, served) {
    this.line = line;
    this.points = []; // { x, y, from, to, share }
    this.marks = new Map(); // arrêt : rang de son point
    const starts = [0];
    for (let i = 1; i < path.length; i += 1) {
      starts.push(starts[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    }
    const total = starts.at(-1);
    this.closed = Math.hypot(path[0][0] - path.at(-1)[0], path[0][1] - path.at(-1)[1]) < 50;
    let segment = 1; // on avance le long du tracé : inutile de le relire depuis le début
    const at = (distance) => {
      const wanted = distance > total ? distance - total : distance;
      let i = starts[segment - 1] < wanted ? segment : 1;
      while (i < path.length - 1 && starts[i] < wanted) i += 1;
      segment = i;
      const share = (wanted - starts[i - 1]) / (starts[i] - starts[i - 1] || 1);
      return [0, 1].map((k) => path[i - 1][k] + (path[i][k] - path[i - 1][k]) * share);
    };
    const samples = Array.from({ length: Math.floor(total / 10) + 1 }, (_, i) => [10 * i, ...at(10 * i)]);
    const passed = [];
    for (const station of served) {
      let best = [STOP_REACH_M, null];
      for (const [distance, x, y] of samples) {
        const [dx, dy] = [x - stations[station].x, y - stations[station].y];
        if (Math.abs(dx) >= best[0] || Math.abs(dy) >= best[0]) continue;
        const gap = Math.hypot(dx, dy);
        if (gap < best[0]) best = [gap, distance];
      }
      if (best[1] !== null) passed.push([best[1], station]);
    }
    passed.sort((a, b) => a[0] - b[0]);
    if (this.closed && passed.length) passed.push([passed[0][0] + total, passed[0][1]]);
    for (let i = 1; i < passed.length; i += 1) {
      const [[start, from], [end, to]] = [passed[i - 1], passed[i]];
      const count = Math.max(1, Math.round((end - start) / POINT_M));
      this.marks.set(from, this.points.length);
      for (let k = 0; k < count; k += 1) {
        const [x, y] = at(start + ((end - start) * k) / count);
        this.points.push({ x, y, from, to, share: k / count });
      }
    }
    if (!passed.length) return;
    const [distance, last] = passed.at(-1);
    const [x, y] = at(distance);
    if (!this.closed) this.marks.set(last, this.points.length);
    this.points.push({ x, y, from: last, to: last, share: 0 });
  }

  /** Rangs des points entre deux arrêts, dans le sens du trajet ; null si la voie n'y passe pas. */
  between(from, to) {
    const [a, b] = [this.marks.get(from), this.marks.get(to)];
    if (a === undefined || b === undefined) return null;
    const range = (start, end) => {
      const step = start <= end ? 1 : -1;
      return Array.from({ length: Math.abs(end - start) + 1 }, (_, i) => start + i * step);
    };
    const direct = range(a, b);
    if (!this.closed) return direct;
    const last = this.points.length - 1; // même endroit que le point 0
    const around = a < b ? [...range(a, 0), ...range(last, b)] : [...range(a, last), ...range(0, b)];
    return around.length < direct.length ? around : direct;
  }
}

/** Temps en un point de voie ; tout près du départ, on y va directement à pied. */
export function trackTime({ x, y, from, to, share }, origin, minutes) {
  return Math.min(
    minutes[from] * (1 - share) + minutes[to] * share,
    Math.hypot(x - origin.x, y - origin.y) / WALK,
  );
}

/** Quelques points des voies, bien espacés, pour que les rues voisines suivent le tram. */
export function supports(tracks, spacing = 130) {
  const kept = [];
  for (const { points } of tracks) {
    for (const p of points) {
      if (p.share && kept.every((k) => (
        Math.abs(k.x - p.x) > spacing || Math.hypot(k.x - p.x, k.y - p.y) > spacing))) kept.push(p);
    }
  }
  return kept;
}
