// Le fil d'une ligne : son tracé déroulé en ligne droite, avec ses fourches. Géométrie pure, sans DOM.

const NEAR_M = 60; // deux voies plus proches que cela suivent le même chemin
const BRANCH_MIN_M = 300; // en dessous, ce n'est qu'une boucle de terminus
const SAME_END_M = 300;
const TERMINUS_M = 400;
const M_PER_DEG = 111_195;

function strandOf(points, fork = 0, step = 1) {
  const at = [fork];
  for (let i = 1; i < points.length; i += 1) {
    const [x, y] = points[i];
    at.push(at[i - 1] + step * Math.hypot(x - points[i - 1][0], y - points[i - 1][1]));
  }
  return { points, at, step };
}

/** Point du brin le plus proche : { gap, at (mètres sur le fil), along (direction du tracé à cet endroit) }. */
function nearest({ points, at }, [x, y]) {
  let best = { gap: Infinity };
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = points[i - 1];
    const dx = points[i][0] - ax;
    const dy = points[i][1] - ay;
    const square = dx * dx + dy * dy;
    if (!square) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / square));
    const gap = Math.hypot(x - ax - t * dx, y - ay - t * dy);
    if (gap < best.gap) best = { gap, at: at[i - 1] + t * (at[i] - at[i - 1]), along: [dx, dy] };
  }
  return best;
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Déroule une ligne : le parcours le plus long sert de tronc, les autres n'ajoutent que leurs branches.
 * `strands` : { from, to (0 à 1), row (0 : tronc), name (terminus au bout) } ; `place(point, cap)` y pose un véhicule.
 */
export function buildThread(paths, stops = []) {
  const usable = paths.filter((path) => path.length > 1);
  if (!usable.length) return null;
  const scale = Math.cos((usable[0][0][1] * Math.PI) / 180) * M_PER_DEG;
  const meters = ([lon, lat]) => [lon * scale, lat * M_PER_DEG];
  const routes = usable.map((path) => strandOf(path.map(meters))).sort((a, b) => b.at.at(-1) - a.at.at(-1));
  const trunk = routes[0];
  const strands = [trunk];
  const ends = [trunk.points[0], trunk.points.at(-1)];

  for (const { points } of routes.slice(1)) {
    const spots = points.map((point) => nearest(trunk, point));
    const first = spots.findIndex(({ gap }) => gap < NEAR_M);
    const last = spots.findLastIndex(({ gap }) => gap < NEAR_M);
    if (first < 0 || first === last) continue;
    const sameWay = spots[last].at > spots[first].at;
    // Chaque branche se lit de la fourche vers son terminus.
    for (const [tail, fork, step] of [
      [points.slice(0, first + 1).reverse(), spots[first].at, sameWay ? -1 : 1],
      [points.slice(last), spots[last].at, sameWay ? 1 : -1],
    ]) {
      const branch = strandOf(tail, fork, step);
      if (Math.abs(branch.at.at(-1) - fork) < BRANCH_MIN_M) continue;
      if (ends.some((end) => distance(end, tail.at(-1)) < SAME_END_M)) continue;
      ends.push(tail.at(-1));
      strands.push(branch);
    }
  }

  const all = strands.flatMap(({ at }) => [at[0], at.at(-1)]);
  const start = Math.min(...all);
  const span = Math.max(...all) - start;
  const x = (at) => (at - start) / span;
  const places = stops.map((stop) => ({ name: stop.name, point: meters([stop.lon, stop.lat]) }));
  const nameAt = (point) => {
    const [found] = places.map(({ name, point: p }) => ({ name, gap: distance(p, point) })).sort((a, b) => a.gap - b.gap);
    return found?.gap < TERMINUS_M ? found.name : '';
  };
  const rows = { 1: 0, '-1': 0 };
  strands.forEach((strand, i) => { strand.row = i ? (rows[strand.step] += 1) : 0; });

  return {
    startName: nameAt(trunk.points[0]),
    endName: nameAt(trunk.points.at(-1)),
    branches: strands.slice(1).map(({ at, points, row, step }) =>
      ({ from: x(at[0]), to: x(at.at(-1)), row, atStart: step < 0, name: nameAt(points.at(-1)) })),
    from: x(0),
    to: x(trunk.at.at(-1)),
    rows: Math.max(rows[1], rows['-1']) + 1,
    /** { x (0 à 1), row, forward } ; `forward` vaut null sans cap connu. */
    place(point, bearing) {
      const spot = meters(point);
      const [best] = strands.map((strand) => ({ strand, ...nearest(strand, spot) }))
        .sort((a, b) => a.gap - b.gap);
      let forward = null;
      if (bearing != null) {
        const angle = (bearing * Math.PI) / 180;
        const along = best.along[0] * Math.sin(angle) + best.along[1] * Math.cos(angle);
        forward = along * best.strand.step > 0;
      }
      return { x: x(best.at), row: best.strand.row, forward };
    },
  };
}
