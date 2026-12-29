// La feuille élastique : chaque point de la ville garde sa direction depuis le départ, mais sa
// distance devient un temps de trajet.
import { WALK } from './journeys.js';
import { trackTime } from './tracks.js';

export const SHEET = { west: -18100, east: 16560, north: -18520, south: 12640, step: 180 };
export const REACH = 165; // mètres dessinés par minute de trajet

const COLUMNS = Math.floor((SHEET.east - SHEET.west) / SHEET.step) + 1;
const ROWS = Math.floor((SHEET.south - SHEET.north) / SHEET.step) + 1;
const NEAREST = 8;
const BLOCK = 4; // côté, en points, des carrés où l'on cherche ensemble les arrêts proches
const ANGLES = 360;
const RINGS = 160;
const PASSES = 3;
const TRAM_LEAD = 0.12; // poids d'un arrêt de bus face à un arrêt de tram
const FAR = 37_000;
const FASTEST = 2500; // mètres par minute : pente minimale, pour que rien ne s'écrase en un trait
const BLUR = [0,0.05,0.25,0.4,0.25,0.05,0];

const RADII = Float64Array.from({ length: RINGS + 2 }, (_, ring) => FAR * (ring / RINGS) ** 1.6);
const radius = (ring) => RADII[ring];

export class Sheet {
  /** `supports` : points de voie qui comptent comme des arrêts, voir tracks.js. */
  constructor(stops, supports) {
    this.supports = supports;
    this.stops = stops.length;
    const stations = [...stops, ...supports.map((p) => ({ ...p, tram: true }))];
    this.columns = COLUMNS;
    this.rows = ROWS;
    const count = COLUMNS * ROWS;
    this.true = new Float32Array(2 * count);
    this.times = new Float32Array(count);
    this.weights = new Float32Array(count); // la campagne loin de tout arrêt compte peu
    this.near = new Uint16Array(count * NEAREST);
    this.walks = new Float32Array(count * NEAREST);
    this.tram = Float32Array.from(stations, (s) => (s.tram ? 1 : TRAM_LEAD));
    this.stations = stations;
    this.fix = new Float32Array(count); // retouche qui ramène les arrêts à leur temps exact
    this.table = new Float32Array(ANGLES * (RINGS + 1));
    this.pulls = new Float64Array(count * NEAREST); // poids de chaque arrêt proche
    for (let row = 0; row < ROWS; row += BLOCK) {
      for (let column = 0; column < COLUMNS; column += BLOCK) this.closest(row, column);
    }
  }

  /**
   * Les arrêts les plus proches de chaque point d'un petit carré de la grille. Seuls ceux qui peuvent en
   * faire partie sont comparés : ils sont choisis une fois, depuis le milieu du carré.
   */
  closest(top, left) {
    const { stations, walks, near } = this;
    const half = ((BLOCK - 1) * SHEET.step) / 2;
    const middleX = SHEET.west + left * SHEET.step + half;
    const middleY = SHEET.north + top * SHEET.step + half;
    const gaps = new Float64Array(stations.length);
    const least = new Float64Array(NEAREST).fill(Infinity);
    for (let i = 0; i < gaps.length; i += 1) {
      const dx = stations[i].x - middleX;
      const dy = stations[i].y - middleY;
      const gap = Math.sqrt(dx * dx + dy * dy);
      gaps[i] = gap;
      let k = NEAREST - 1;
      if (gap >= least[k]) continue;
      while (k > 0 && least[k - 1] > gap) { least[k] = least[k - 1]; k -= 1; }
      least[k] = gap;
    }
    const limit = least[NEAREST - 1] + 2 * Math.SQRT2 * half + 1;
    const ranks = [];
    for (let i = 0; i < gaps.length; i += 1) if (gaps[i] <= limit) ranks.push(i);

    const [bottom, right] = [Math.min(ROWS, top + BLOCK), Math.min(COLUMNS, left + BLOCK)];
    for (let row = top; row < bottom; row += 1) for (let column = left; column < right; column += 1) {
      const n = row * COLUMNS + column;
      const x = SHEET.west + column * SHEET.step;
      const y = SHEET.north + row * SHEET.step;
      this.true[2 * n] = x;
      this.true[2 * n + 1] = y;
      // Tenus dans l'ordre au fil de la lecture.
      const base = n * NEAREST;
      walks.fill(Infinity, base, base + NEAREST);
      for (const i of ranks) {
        const walk = Math.sqrt((stations[i].x - x) ** 2 + (stations[i].y - y) ** 2) / WALK;
        let k = base + NEAREST - 1;
        if (walk >= walks[k]) continue;
        while (k > base && walks[k - 1] > walk) { walks[k] = walks[k - 1]; near[k] = near[k - 1]; k -= 1; }
        walks[k] = walk;
        near[k] = i;
      }
      for (let k = base; k < base + NEAREST; k += 1) {
        this.pulls[k] = this.tram[near[k]] / (walks[k] * walks[k] + 0.5) ** 2;
      }
      this.weights[n] = 0.004 + Math.exp(-walks[base] / 1.5);
    }
  }

  /** Prépare la déformation : temps en chaque point, puis temps croissants le long de chaque rayon. */
  stretch(origin, stopMinutes) {
    const minutes = new Float32Array(this.stations.length);
    minutes.set(stopMinutes);
    this.supports.forEach((p, i) => { minutes[this.stops + i] = trackTime(p, origin, minutes); });
    this.origin = origin;
    const { times, near, walks, pulls, table } = this;
    for (let n = 0; n < times.length; n += 1) {
      // Une surface qui passe par les arrêts. Y ajouter la marche entre deux arrêts éloignerait les
      // arrêts eux-mêmes ; elle ne compte que loin de tout arrêt.
      const direct = Math.hypot(this.true[2 * n] - origin.x, this.true[2 * n + 1] - origin.y) / WALK;
      let sum = 0;
      let total = 0;
      for (let k = n * NEAREST; k < (n + 1) * NEAREST; k += 1) {
        const pull = pulls[k];
        sum += pull * minutes[near[k]];
        total += pull;
      }
      times[n] = Math.min(direct, sum / total + Math.max(0, walks[n * NEAREST] - 6));
    }
    const rough = new Float32Array(table.length);
    for (let a = 0; a < ANGLES; a += 1) this.ray(a, rough);
    // Une moyenne entre rayons voisins garde des temps croissants.
    for (let a = 0; a < ANGLES; a += 1) {
      for (let r = 0; r <= RINGS; r += 1) {
        let sum = 0;
        for (let k = -3; k <= 3; k += 1) sum += BLUR[k + 3] * rough[((a + k + ANGLES) % ANGLES) * (RINGS + 1) + r];
        table[a * (RINGS + 1) + r] = sum;
      }
    }
    this.settle(minutes);
  }

  /** Retouche locale : ce qui sépare encore chaque arrêt de son temps, étalé autour de lui. */
  settle(minutes) {
    const { fix, near, pulls, stations } = this;
    fix.fill(0);
    const rest = new Float32Array(stations.length);
    for (let pass = 0; pass < PASSES; pass += 1) {
      stations.forEach((s, i) => { rest[i] = minutes[i] - this.time(s.x, s.y); });
      for (let n = 0; n < fix.length; n += 1) {
        let sum = 0;
        let total = 0.02;
        for (let k = n * NEAREST; k < (n + 1) * NEAREST; k += 1) {
          const pull = pulls[k];
          sum += pull * rest[near[k]];
          total += pull;
        }
        fix[n] += sum / total;
      }
    }
  }

  /** Régression monotone des temps le long d'un rayon (« pool adjacent violators »). */
  ray(angle, result) {
    const turn = (2 * Math.PI * angle) / ANGLES;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const values = [], weights = [], sizes = [];
    for (let r = 1; r <= RINGS; r += 1) {
      const reach = radius(r);
      const [x, y] = [this.origin.x + cos * reach, this.origin.y + sin * reach];
      let weight = this.sample(x, y, this.weights);
      // Hors de la feuille, à pied ; tout près du départ, la marche est plus fine que la grille.
      let value = weight ? Math.min(this.sample(x, y, this.times), reach / WALK) : reach / WALK;
      weight = Math.max(weight, 0.004);
      value -= reach / FASTEST;
      weight *= radius(r + 1) - reach;
      let size = 1;
      while (values.length && values.at(-1) > value) {
        const other = weights.pop();
        value = (value * weight + values.pop() * other) / (weight + other);
        weight += other;
        size += sizes.pop();
      }
      values.push(value); weights.push(weight); sizes.push(size);
    }
    let r = 1;
    const base = angle * (RINGS + 1);
    result[base] = 0;
    values.forEach((value, i) => {
      for (let k = 0; k < sizes[i]; k += 1, r += 1) result[base + r] = Math.max(0, value) + radius(r) / FASTEST;
    });
  }

  /** Valeur d'une grille entre ses points ; nulle en dehors de la feuille. */
  sample(x, y, grid) {
    const column = (x - SHEET.west) / SHEET.step;
    const row = (y - SHEET.north) / SHEET.step;
    if (column < 0 || row < 0 || column > COLUMNS - 1 || row > ROWS - 1) return 0;
    const [i, j] = [Math.min(COLUMNS - 2, Math.floor(column)), Math.min(ROWS - 2, Math.floor(row))];
    const n = j * COLUMNS + i;
    const [u, v] = [column - i, row - j];
    return (grid[n] * (1 - u) + grid[n + 1] * u) * (1 - v) + (grid[n + COLUMNS] * (1 - u) + grid[n + COLUMNS + 1] * u) * v;
  }

  /** Temps dessiné en un point. */
  time(x, y) {
    const [dx, dy] = [x - this.origin.x, y - this.origin.y];
    const reach = Math.hypot(dx, dy);
    const turn = ((Math.atan2(dy, dx) / (2 * Math.PI) + 1) % 1) * ANGLES;
    const ring = Math.min(RINGS - 0.001, RINGS * (reach / FAR) ** (1 / 1.6));
    const [a, r] = [Math.floor(turn), Math.floor(ring)];
    const along = (reach - radius(r)) / (radius(r + 1) - radius(r));
    const at = (angle) => {
      const base = (angle % ANGLES) * (RINGS + 1) + r;
      return this.table[base] * (1 - along) + this.table[base + 1] * along;
    };
    const smooth = at(a) * (1 - (turn - a)) + at(a + 1) * (turn - a);
    return Math.max(0, smooth + this.sample(x, y, this.fix));
  }

  /** Position dessinée et temps d'un point ; `pull` va de 0 (vraie carte) à 1 (élastique). */
  place(x, y, pull) {
    const time = this.time(x, y);
    const [dx, dy] = [x - this.origin.x, y - this.origin.y];
    const reach = Math.hypot(dx, dy) || 1;
    const scale = 1 - pull + (pull * time * REACH) / reach;
    return [this.origin.x + dx * scale, this.origin.y + dy * scale, time];
  }

  /** Point réel situé à `time` minutes dans une direction. */
  atTime(turn, time) {
    const base = (Math.round((turn / (2 * Math.PI)) * ANGLES + ANGLES) % ANGLES) * (RINGS + 1);
    let r = 0;
    while (r < RINGS - 1 && this.table[base + r + 1] < time) r += 1;
    const [low, high] = [this.table[base + r], this.table[base + r + 1]];
    const reach = radius(r) + ((radius(r + 1) - radius(r)) * (time - low)) / (high - low || 1);
    return [this.origin.x + Math.cos(turn) * reach, this.origin.y + Math.sin(turn) * reach];
  }
}
