// Repère de la maquette : x vers l'est, y en hauteur, z vers le sud, en mètres depuis le centre-ville.

const E = 0.0818191910428158;
const N = 0.725607765053267;
const C = 11_754_255.426096;
const rad = Math.PI / 180;

/** Longitude et latitude vers Lambert 93, la projection des données de la ville. */
export function lambert(lon, lat) {
  const sine = Math.sin(lat * rad);
  const radius = C * Math.exp(-N * (Math.atanh(sine) - E * Math.atanh(E * sine)));
  const angle = N * (lon - 3) * rad;
  return [700_000 + radius * Math.sin(angle), 12_655_612.049876 - radius * Math.cos(angle)];
}

export async function unzip(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(url);
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

const CELL = 10; // m

/** Altitude des voies de tram d'un quartier, ponts compris, relevée tous les 5 m. */
export class Rails {
  constructor(profiles, ground) {
    this.lines = new Map(Object.entries(profiles).map(([line, list]) => {
      const cells = new Map();
      for (let i = 0; i < list.length; i += 3) {
        const point = [ground.west + list[i] / 10, ground.south - list[i + 1] / 10, list[i + 2] / 10];
        const key = `${Math.floor(point[0] / CELL)},${Math.floor(point[1] / CELL)}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(point);
      }
      return [line, cells];
    }));
  }

  /** Altitude, ou null s'il n'y a pas de voie connue à cet endroit. */
  height(line, x, z) {
    const cells = this.lines.get(line);
    const [column, row] = [Math.floor(x / CELL), Math.floor(z / CELL)];
    let sum = 0;
    let weights = 0;
    for (let i = column - 1; i <= column + 1; i += 1) {
      for (let j = row - 1; j <= row + 1; j += 1) {
        for (const [px, pz, level] of cells?.get(`${i},${j}`) ?? []) {
          const weight = Math.max(0, 1 - ((px - x) ** 2 + (pz - z) ** 2) / (CELL * CELL)) ** 2;
          sum += weight * level;
          weights += weight;
        }
      }
    }
    return weights > 0 ? sum / weights : null;
  }
}

/** Relief en grille régulière ; `west` et `south` : son coin, dans le repère de la maquette. */
export class Ground {
  constructor(heights, { west, south, step, columns, rows, scale }) {
    Object.assign(this, { heights, west, south, step, columns, rows, scale });
  }

  height(x, z) {
    const u = Math.max(0, Math.min((x - this.west) / this.step, this.columns - 1.001));
    const v = Math.max(0, Math.min((this.south - z) / this.step, this.rows - 1.001));
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const at = (a, b) => this.heights[b * this.columns + a] / this.scale;
    const south = at(i, j) + (at(i + 1, j) - at(i, j)) * (u - i);
    const north = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * (u - i);
    return south + (north - south) * (v - j);
  }
}
