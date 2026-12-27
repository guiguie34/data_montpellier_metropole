// Découpage et alignement des lignes de tram qui partagent des voies.
// Géométrie pure en mètres locaux (projection équirectangulaire), sans DOM ni MapLibre.

const EARTH_M = 6_371_000;
const RAD = Math.PI / 180;
const M_PER_DEG_LAT = EARTH_M * RAD;
const DEFAULT_CENTER = [3.8767, 43.6109]; // Montpellier

const SAMPLE_M = 10; // pas d'échantillonnage le long des tracés
const NEAR_M = 26; // rayon de voisinage entre deux voies
const COS_MIN = 0.78; // même direction à un demi-tour près (~38,7°)
const MIN_RUN = 16; // ~160 m : seuil de suppression des partages et comblement des trous
const LOOP_CLOSE_M = 30; // distance max entre début et fin pour reconnaître une boucle
const JOIN_M = 6; // distance de raccord d'une branche unique sur le tronc
const JOIN_MAX_STEPS = 20;
const SMOOTH_POS = 4; // lissage de la position (90 m)
const SMOOTH_SLOT = 5; // lissage du slot (~100 m)
const SIMPLIFY_M = 1; // tolérance Douglas-Peucker (m)
const CELL_M = 30; // taille de cellule pour la détection de voisinage
const LOCATE_CELL_M = 80; // taille de cellule pour locate et marks
const LOCATE_MAX_M = 60; // portée max de locate
const SNAP_KEEP_M = 2; // écart max conservé par rapport à l'axe commun
const MARK_MAX_M = 90; // portée max de marks

const GRID_BIAS = 1_048_576;
const GRID_STRIDE = 2_097_152;

const round6 = (v) => Math.round(v * 1e6) / 1e6;
const roundSlot = (v) => Math.round(v * 1000) / 1000 || 0;
const cellKey = (cx, cy) => (cx + GRID_BIAS) * GRID_STRIDE + (cy + GRID_BIAS);

/** Projection équirectangulaire locale autour du centre du réseau (Montpellier par défaut). */
function createProjection(lines) {
  let sumLon = 0;
  let sumLat = 0;
  let count = 0;
  for (const line of lines) {
    for (const path of line.paths ?? []) {
      if (!path?.length) continue;
      for (const idx of [0, path.length >> 1, path.length - 1]) {
        sumLon += path[idx][0];
        sumLat += path[idx][1];
        count += 1;
      }
    }
  }
  const [lon0, lat0] = count ? [sumLon / count, sumLat / count] : DEFAULT_CENTER;
  const mPerDegLon = M_PER_DEG_LAT * Math.cos(lat0 * RAD);
  return {
    toLocal: ([lon, lat]) => [(lon - lon0) * mPerDegLon, (lat - lat0) * M_PER_DEG_LAT],
    toLonLat: ([x, y]) => [round6(lon0 + x / mPerDegLon), round6(lat0 + y / M_PER_DEG_LAT)],
  };
}

/** Grille spatiale légère à clés entières. */
class SpatialGrid {
  constructor(cellSize) {
    this.cellSize = cellSize;
    this.buckets = new Map();
  }

  add(x, y, item) {
    const key = cellKey(Math.floor(x / this.cellSize), Math.floor(y / this.cellSize));
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = [];
      this.buckets.set(key, bucket);
    }
    bucket.push(item);
  }

  forEachNear(x, y, radiusCells, fn) {
    const cx = Math.floor(x / this.cellSize);
    const cy = Math.floor(y / this.cellSize);
    for (let dx = -radiusCells; dx <= radiusCells; dx += 1) {
      for (let dy = -radiusCells; dy <= radiusCells; dy += 1) {
        const bucket = this.buckets.get(cellKey(cx + dx, cy + dy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 1) fn(bucket[i]);
      }
    }
  }
}

/** Tangentes unitaires à chaque sommet (cycliques sur une boucle). */
function computeTangents(pts, closed) {
  const n = pts.length;
  const tx = new Float64Array(n);
  const ty = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const a = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
    const b = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    tx[i] = dx / len;
    ty[i] = dy / len;
  }
  return { tx, ty };
}

/** Échantillonne un tracé brut tous les ~10 m en coordonnées locales. */
function samplePath(rawCoords, toLocal) {
  if (!rawCoords || rawCoords.length < 2) return null;
  const local = [];
  for (let i = 0; i < rawCoords.length; i += 1) {
    const p = toLocal(rawCoords[i]);
    if (!local.length || Math.hypot(p[0] - local.at(-1)[0], p[1] - local.at(-1)[1]) > 1e-4) {
      local.push(p);
    }
  }
  if (local.length < 2) return null;

  const cum = new Float64Array(local.length);
  for (let i = 1; i < local.length; i += 1) {
    cum[i] = cum[i - 1] + Math.hypot(local[i][0] - local[i - 1][0], local[i][1] - local[i - 1][1]);
  }
  const total = cum[local.length - 1];
  if (total < 1) return null;

  const closed =
    Math.hypot(local[0][0] - local.at(-1)[0], local[0][1] - local.at(-1)[1]) < LOOP_CLOSE_M &&
    total > 2 * LOOP_CLOSE_M;

  const n = closed ? Math.max(4, Math.round(total / SAMPLE_M)) : Math.max(2, Math.ceil(total / SAMPLE_M) + 1);
  const step = closed ? total / n : total / (n - 1);
  const pts = new Array(n);
  let seg = 0;
  for (let i = 0; i < n; i += 1) {
    const d = closed ? i * step : Math.min(total, i * step);
    while (seg < local.length - 2 && cum[seg + 1] < d) seg += 1;
    const span = cum[seg + 1] - cum[seg] || 1;
    const t = (d - cum[seg]) / span;
    pts[i] = [
      local[seg][0] + (local[seg + 1][0] - local[seg][0]) * t,
      local[seg][1] + (local[seg + 1][1] - local[seg][1]) * t,
    ];
  }
  const { tx, ty } = computeTangents(pts, closed);
  return { pts, tx, ty, closed };
}

/** Cherche l'échantillon le plus proche dans une grille, avec filtrage optionnel sur la direction. */
function findNearestSample(grid, x, y, tx, ty, maxDist, minCos) {
  const maxD2 = maxDist * maxDist;
  const radius = Math.max(1, Math.ceil(maxDist / grid.cellSize));
  let best = null;
  let bestD2 = maxD2;
  grid.forEachNear(x, y, radius, (s) => {
    const dx = s.x - x;
    const dy = s.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 >= bestD2) return;
    if (minCos > 0 && Math.abs(s.tx * tx + s.ty * ty) <= minCos) return;
    bestD2 = d2;
    best = s;
  });
  return best;
}

/**
 * Déduplique les tracés d'une même ligne : conserve le premier en entier et n'ajoute
 * des suivants que les branches ou boucles écartées de plus de 26 m, raccordées sans trou.
 */
function deduplicateLine(rawPaths, toLocal) {
  const pieces = [];
  const keptGrid = new SpatialGrid(CELL_M);

  const indexPiece = (piece, pieceIdx) => {
    for (let i = 0; i < piece.pts.length; i += 1) {
      keptGrid.add(piece.pts[i][0], piece.pts[i][1], {
        x: piece.pts[i][0],
        y: piece.pts[i][1],
        tx: piece.tx[i],
        ty: piece.ty[i],
        pieceIdx,
        idx: i,
      });
    }
  };

  for (const raw of rawPaths ?? []) {
    const sampled = samplePath(raw, toLocal);
    if (!sampled) continue;

    if (!pieces.length) {
      const piece = { ...sampled, joinStart: null, joinEnd: null };
      pieces.push(piece);
      indexPiece(piece, 0);
      continue;
    }

    const { pts, tx, ty, closed } = sampled;
    const n = pts.length;
    const dup = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      if (findNearestSample(keptGrid, pts[i][0], pts[i][1], tx[i], ty[i], NEAR_M, COS_MIN)) {
        dup[i] = 1;
      }
    }

    // Si aucun doublon sur tout le tracé, on le garde tel quel (ex. deux voies éloignées).
    let hasDup = false;
    let hasUnique = false;
    for (let i = 0; i < n; i += 1) {
      if (dup[i]) hasDup = true;
      else hasUnique = true;
    }
    if (!hasUnique) continue;
    if (!hasDup) {
      const piece = { pts, tx, ty, closed, joinStart: null, joinEnd: null };
      const idx = pieces.length;
      pieces.push(piece);
      indexPiece(piece, idx);
      continue;
    }

    // Extrait chaque tronçon unique (non dupliqué) et l'étend jusqu'au point de raccord.
    for (let i = 0; i < n; ) {
      if (dup[i]) {
        i += 1;
        continue;
      }
      let j = i;
      while (j < n && !dup[j]) j += 1;

      // Ne retient que les tronçons réellement écartés (> NEAR_M en distance pure aussi).
      let reallyFar = false;
      for (let k = i; k < j; k += 1) {
        if (!findNearestSample(keptGrid, pts[k][0], pts[k][1], 0, 0, NEAR_M, 0)) {
          reallyFar = true;
          break;
        }
      }
      if (!reallyFar) {
        i = j;
        continue;
      }

      let start = i;
      let joinStart = null;
      if (start > 0) {
        let steps = 0;
        while (start > 0 && steps < JOIN_MAX_STEPS) {
          const near = findNearestSample(keptGrid, pts[start - 1][0], pts[start - 1][1], 0, 0, JOIN_M, 0);
          start -= 1;
          steps += 1;
          if (near) {
            joinStart = { pieceIdx: near.pieceIdx, idx: near.idx };
            break;
          }
        }
        if (!joinStart) {
          const near = findNearestSample(keptGrid, pts[start][0], pts[start][1], 0, 0, NEAR_M * 1.5, 0);
          if (near) joinStart = { pieceIdx: near.pieceIdx, idx: near.idx };
        }
      }

      let end = j;
      let joinEnd = null;
      if (end < n) {
        let steps = 0;
        while (end < n && steps < JOIN_MAX_STEPS) {
          const near = findNearestSample(keptGrid, pts[end][0], pts[end][1], 0, 0, JOIN_M, 0);
          end += 1;
          steps += 1;
          if (near) {
            joinEnd = { pieceIdx: near.pieceIdx, idx: near.idx };
            break;
          }
        }
        if (!joinEnd) {
          const near = findNearestSample(keptGrid, pts[end - 1][0], pts[end - 1][1], 0, 0, NEAR_M * 1.5, 0);
          if (near) joinEnd = { pieceIdx: near.pieceIdx, idx: near.idx };
        }
      }

      const subPts = pts.slice(start, end);
      if (subPts.length >= 2) {
        const tangents = computeTangents(subPts, false);
        const piece = {
          pts: subPts,
          tx: tangents.tx,
          ty: tangents.ty,
          closed: false,
          joinStart,
          joinEnd,
        };
        const pieceIdx = pieces.length;
        pieces.push(piece);
        indexPiece(piece, pieceIdx);
      }
      i = j;
    }
  }
  return pieces;
}

/** Comble les trous (< minLen) ou supprime les partages courts (< minLen). */
function fillShortRuns(flags, minLen, targetVal, closed) {
  const n = flags.length;
  if (n < 2) return;

  if (closed) {
    let start = -1;
    for (let i = 0; i < n; i += 1) {
      if (flags[i] !== flags[(i - 1 + n) % n]) {
        start = i;
        break;
      }
    }
    if (start === -1) return; // uniforme sur toute la boucle
    let offset = 0;
    while (offset < n) {
      const val = flags[(start + offset) % n];
      let len = 0;
      while (offset + len < n && flags[(start + offset + len) % n] === val) len += 1;
      if (val === targetVal && len < minLen) {
        for (let k = 0; k < len; k += 1) flags[(start + offset + k) % n] = !val;
      }
      offset += len;
    }
    return;
  }

  for (let i = 0; i < n; ) {
    let j = i;
    while (j < n && flags[j] === flags[i]) j += 1;
    const len = j - i;
    if (flags[i] === targetVal && len < minLen) {
      // Un trou (false) n'est comblé qu'entre deux partages ; un partage (true) court est retiré
      // sauf s'il couvre l'intégralité du tracé.
      const canFlip = targetVal ? !(i === 0 && j === n) : i > 0 && j < n;
      if (canFlip) flags.fill(!targetVal, i, j);
    }
    i = j;
  }
}

/** Moyenne glissante de demi-largeur `w` (cyclique sur une boucle). */
function smoothArray(values, w, closed) {
  const n = values.length;
  const out = new Float64Array(n);
  if (!n) return out;

  if (closed) {
    const win = Math.min(w, Math.floor((n - 1) / 2));
    const span = 2 * win + 1;
    let sum = 0;
    for (let k = -win; k <= win; k += 1) sum += values[(k + n) % n];
    for (let i = 0; i < n; i += 1) {
      out[i] = sum / span;
      sum += values[(i + win + 1) % n] - values[(i - win + n) % n];
    }
    return out;
  }

  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) prefix[i + 1] = prefix[i] + values[i];
  for (let i = 0; i < n; i += 1) {
    const u = Math.max(0, i - w);
    const v = Math.min(n, i + w + 1);
    out[i] = (prefix[v] - prefix[u]) / (v - u);
  }
  return out;
}

/** Distance au carré d'un point au segment [a, b]. */
function pointToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 1e-12) {
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  }
  const qx = ax + dx * t;
  const qy = ay + dy * t;
  const ex = px - qx;
  const ey = py - qy;
  return { d2: ex * ex + ey * ey, t, qx, qy };
}

/** Simplification Ramer-Douglas-Peucker itérative en mètres (préserve les extrémités). */
function simplifyDP(pts, tol) {
  const n = pts.length;
  if (n <= 2) return pts;
  const tol2 = tol * tol;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack = [[0, n - 1]];

  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a <= 1) continue;
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    let maxD2 = -1;
    let maxIdx = -1;
    for (let i = a + 1; i < b; i += 1) {
      const { d2 } = pointToSegment(pts[i][0], pts[i][1], ax, ay, bx, by);
      if (d2 > maxD2) {
        maxD2 = d2;
        maxIdx = i;
      }
    }
    if (maxD2 > tol2 && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([a, maxIdx], [maxIdx, b]);
    }
  }

  const out = [];
  for (let i = 0; i < n; i += 1) {
    if (keep[i]) out.push(pts[i]);
  }
  return out;
}

/** Découpe un tronçon en features GeoJSON jointives à `slot` et `shared` constants. */
function buildPieceFeatures(piece, lineId, toLonLat) {
  const { q, slot, shared, closed } = piece;
  const n = q.length;
  const segCount = closed ? n : n - 1;
  if (segCount < 1) return [];

  const segSlot = new Float64Array(segCount);
  const segShared = new Uint16Array(segCount);
  for (let e = 0; e < segCount; e += 1) {
    const j = (e + 1) % n;
    segSlot[e] = roundSlot((slot[e] + slot[j]) / 2);
    segShared[e] = Math.max(shared[e], shared[j]);
  }

  // Regroupe les segments consécutifs de mêmes (slot, shared).
  const runs = [];
  for (let e = 0; e < segCount; ) {
    let end = e + 1;
    while (end < segCount && segSlot[end] === segSlot[e] && segShared[end] === segShared[e]) {
      end += 1;
    }
    runs.push({ start: e, len: end - e, slot: segSlot[e], shared: segShared[e] });
    e = end;
  }

  // Sur une boucle, fusionne le dernier groupe avec le premier s'ils ont les mêmes propriétés.
  if (closed && runs.length > 1) {
    const first = runs[0];
    const last = runs.at(-1);
    if (first.slot === last.slot && first.shared === last.shared) {
      runs[0] = {
        start: last.start,
        len: last.len + first.len,
        slot: first.slot,
        shared: first.shared,
      };
      runs.pop();
    }
  }

  const features = [];
  for (const run of runs) {
    const localPts = new Array(run.len + 1);
    for (let k = 0; k <= run.len; k += 1) {
      localPts[k] = q[(run.start + k) % n];
    }
    const simplified = simplifyDP(localPts, SIMPLIFY_M);
    const coords = [];
    for (let i = 0; i < simplified.length; i += 1) {
      const ll = toLonLat(simplified[i]);
      if (
        !coords.length ||
        ll[0] !== coords.at(-1)[0] ||
        ll[1] !== coords.at(-1)[1] ||
        i === simplified.length - 1
      ) {
        coords.push(ll);
      }
    }
    if (coords.length >= 2) {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: { line: lineId, slot: run.slot, shared: run.shared },
      });
    }
  }
  return features;
}

/**
 * Construit les couloirs de tram à partir des lignes de /api/network.
 * @param {Iterable<{ id: string, color?: string, paths: number[][][] }>} lines
 */
export function buildCorridors(lines) {
  const input = [...(lines ?? [])].filter((l) => l && l.id != null && Array.isArray(l.paths));
  const ids = input.map((l) => String(l.id)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const rawById = new Map(input.map((l) => [String(l.id), l]));
  const { toLocal, toLonLat } = createProjection(input);

  // 1. Déduplication de chaque ligne en tronçons canoniques + grilles spatiales brutes.
  const lineData = new Map();
  const rawGrids = new Map();
  for (const id of ids) {
    const pieces = deduplicateLine(rawById.get(id).paths, toLocal);
    const grid = new SpatialGrid(CELL_M);
    pieces.forEach((piece, pieceIdx) => {
      for (let i = 0; i < piece.pts.length; i += 1) {
        grid.add(piece.pts[i][0], piece.pts[i][1], {
          x: piece.pts[i][0],
          y: piece.pts[i][1],
          tx: piece.tx[i],
          ty: piece.ty[i],
          pieceIdx,
          idx: i,
        });
      }
    });
    lineData.set(id, { id, pieces });
    rawGrids.set(id, grid);
  }

  // 2. Détection des voisinages et filtrage morphologique (~160 m).
  for (const id of ids) {
    const { pieces } = lineData.get(id);
    for (const piece of pieces) {
      const n = piece.pts.length;
      piece.near = new Map();
      piece.has = new Map();
      for (const otherId of ids) {
        if (otherId === id) {
          const allTrue = new Array(n).fill(true);
          piece.has.set(id, allTrue);
          continue;
        }
        const grid = rawGrids.get(otherId);
        const near = new Array(n);
        const has = new Array(n);
        for (let i = 0; i < n; i += 1) {
          const hit = findNearestSample(grid, piece.pts[i][0], piece.pts[i][1], piece.tx[i], piece.ty[i], NEAR_M, COS_MIN);
          near[i] = hit;
          has[i] = hit !== null;
        }
        fillShortRuns(has, MIN_RUN, false, piece.closed);
        fillShortRuns(has, MIN_RUN, true, piece.closed);
        piece.near.set(otherId, near);
        piece.has.set(otherId, has);
      }
    }
  }

  // 2b. Accord mutuel : un partage n'existe que si les deux lignes s'y reconnaissent.
  const mutualDrops = [];
  for (const id of ids) {
    const { pieces } = lineData.get(id);
    for (const piece of pieces) {
      const n = piece.pts.length;
      for (const otherId of ids) {
        if (otherId === id) continue;
        const has = piece.has.get(otherId);
        const near = piece.near.get(otherId);
        const otherPieces = lineData.get(otherId).pieces;
        const toDrop = [];
        for (let i = 0; i < n; i += 1) {
          if (!has[i]) continue;
          const hit = near[i];
          if (!hit) continue;
          const otherPiece = otherPieces[hit.pieceIdx];
          const otherHas = otherPiece.has.get(id);
          const m = otherHas.length;
          let agreed = false;
          for (let d = -3; d <= 3; d += 1) {
            const k = otherPiece.closed ? (hit.idx + d + m) % m : Math.max(0, Math.min(m - 1, hit.idx + d));
            if (otherHas[k]) {
              agreed = true;
              break;
            }
          }
          if (!agreed) toDrop.push(i);
        }
        if (toDrop.length) mutualDrops.push({ has, toDrop, closed: piece.closed });
      }
    }
  }
  for (const { has, toDrop, closed } of mutualDrops) {
    for (const i of toDrop) has[i] = false;
    fillShortRuns(has, MIN_RUN, false, closed);
    fillShortRuns(has, MIN_RUN, true, closed);
  }

  // 2c. Fermeture transitive : si A partage avec B et B avec C au même endroit,
  // les trois forment un même faisceau (évite que A et C se chevauchent sur le même slot).
  const transAdds = [];
  for (const id of ids) {
    const { pieces } = lineData.get(id);
    for (const piece of pieces) {
      const n = piece.pts.length;
      for (const otherId of ids) {
        if (otherId === id) continue;
        const hasOther = piece.has.get(otherId);
        const nearOther = piece.near.get(otherId);
        const otherPieces = lineData.get(otherId).pieces;
        for (let i = 0; i < n; i += 1) {
          if (!hasOther[i]) continue;
          const hit = nearOther[i];
          if (!hit) continue;
          const otherPiece = otherPieces[hit.pieceIdx];
          for (const thirdId of ids) {
            if (thirdId === id || thirdId === otherId) continue;
            if (piece.has.get(thirdId)[i]) continue;
            if (otherPiece.has.get(thirdId)[hit.idx]) {
              transAdds.push([piece.has.get(thirdId), i]);
            }
          }
        }
      }
    }
  }
  for (const [has, i] of transAdds) has[i] = true;

  // 3. Alignement sur l'axe commun (première ligne du faisceau par identifiant) et lissage.
  // Traité dans l'ordre des identifiants pour que l'axe de référence soit déjà calculé.
  for (const id of ids) {
    const { pieces } = lineData.get(id);
    for (const piece of pieces) {
      const n = piece.pts.length;
      const bundles = new Array(n);
      const refIds = new Array(n);
      const shared = new Uint16Array(n);
      const ranks = new Float64Array(n);

      for (let i = 0; i < n; i += 1) {
        const g = [];
        for (const cand of ids) {
          if (piece.has.get(cand)[i]) g.push(cand);
        }
        bundles[i] = g;
        refIds[i] = g[0];
        shared[i] = g.length;
        ranks[i] = g.indexOf(id) - (g.length - 1) / 2;
      }

      // Signe d'orientation figé par tronçon continu de même (ligne, tronçon) de référence :
      // impossible d'inverser le côté au milieu d'un tronçon partagé, tout en distinguant
      // deux branches orientées différemment d'une même ligne (ex. boucle d'Observatoire).
      const runKeys = new Array(n);
      for (let i = 0; i < n; i += 1) {
        const refId = refIds[i];
        if (refId === id) {
          runKeys[i] = id;
          continue;
        }
        const hit = piece.near.get(refId)[i];
        runKeys[i] = hit ? `${refId}:${hit.pieceIdx}` : `${refId}:?`;
      }
      // Résout les éventuels trous comblés (`refId:?`) en héritant du tronçon voisin.
      for (let i = 0; i < n; i += 1) {
        if (!runKeys[i].endsWith(':?')) continue;
        const prefix = `${refIds[i]}:`;
        let resolved = null;
        for (let d = 1; d < n; d += 1) {
          const prev = piece.closed ? (i - d + n) % n : i - d;
          const next = piece.closed ? (i + d) % n : i + d;
          if (prev >= 0 && runKeys[prev].startsWith(prefix) && !runKeys[prev].endsWith(':?')) {
            resolved = runKeys[prev];
            break;
          }
          if (next < n && runKeys[next].startsWith(prefix) && !runKeys[next].endsWith(':?')) {
            resolved = runKeys[next];
            break;
          }
          if (!piece.closed && prev < 0 && next >= n) break;
        }
        if (resolved) runKeys[i] = resolved;
      }

      const runSigns = new Int8Array(n);
      runSigns.fill(1);
      const computeRunSign = (indices, refId) => {
        const nearArr = piece.near.get(refId);
        const refPieces = lineData.get(refId).pieces;
        let dotSum = 0;
        for (const k of indices) {
          let hit = nearArr[k];
          if (!hit) {
            hit = findNearestSample(rawGrids.get(refId), piece.pts[k][0], piece.pts[k][1], piece.tx[k], piece.ty[k], 60, 0.4);
          }
          if (!hit) continue;
          const rp = refPieces[hit.pieceIdx];
          dotSum += piece.tx[k] * rp.qtx[hit.idx] + piece.ty[k] * rp.qty[hit.idx];
        }
        const sign = dotSum >= 0 ? 1 : -1;
        for (const k of indices) runSigns[k] = sign;
      };

      if (piece.closed) {
        let start = -1;
        for (let i = 0; i < n; i += 1) {
          if (runKeys[i] !== runKeys[(i - 1 + n) % n]) {
            start = i;
            break;
          }
        }
        const first = start === -1 ? 0 : start;
        let off = 0;
        while (off < n) {
          const key = runKeys[(first + off) % n];
          const refId = refIds[(first + off) % n];
          const indices = [];
          while (off < n && runKeys[(first + off) % n] === key) {
            indices.push((first + off) % n);
            off += 1;
          }
          if (refId !== id) computeRunSign(indices, refId);
        }
      } else {
        for (let i = 0; i < n; ) {
          const key = runKeys[i];
          const refId = refIds[i];
          const indices = [];
          while (i < n && runKeys[i] === key) {
            indices.push(i);
            i += 1;
          }
          if (refId !== id) computeRunSign(indices, refId);
        }
      }

      const dx = new Float64Array(n);
      const dy = new Float64Array(n);
      const rawSlot = new Float64Array(n);

      for (let i = 0; i < n; i += 1) {
        const refId = refIds[i];
        rawSlot[i] = ranks[i] * runSigns[i];
        if (refId === id) continue;

        let hit = piece.near.get(refId)[i];
        if (!hit) {
          // Dans un trou comblé (< 160 m), recherche élargie pour rester sur l'axe commun.
          hit = findNearestSample(rawGrids.get(refId), piece.pts[i][0], piece.pts[i][1], piece.tx[i], piece.ty[i], 60, 0.4);
        }
        if (hit) {
          const rp = lineData.get(refId).pieces[hit.pieceIdx];
          const [rx, ry] = rp.q[hit.idx];
          const rtx = rp.qtx[hit.idx];
          const rty = rp.qty[hit.idx];
          const u = (piece.pts[i][0] - rx) * rtx + (piece.pts[i][1] - ry) * rty;
          dx[i] = rx + u * rtx - piece.pts[i][0];
          dy[i] = ry + u * rty - piece.pts[i][1];
        }
      }

      const sx = smoothArray(dx, SMOOTH_POS, piece.closed);
      const sy = smoothArray(dy, SMOOTH_POS, piece.closed);
      const q = new Array(n);
      for (let i = 0; i < n; i += 1) {
        q[i] = [piece.pts[i][0] + sx[i], piece.pts[i][1] + sy[i]];
      }
      const { tx: qtx, ty: qty } = computeTangents(q, piece.closed);
      piece.q = q;
      piece.qtx = qtx;
      piece.qty = qty;
      piece.slot = smoothArray(rawSlot, SMOOTH_SLOT, piece.closed);
      piece.shared = shared;
      piece.bundles = bundles;
    }

    // Raccord exact (0 m d'écart) des branches et boucles secondaires sur leur tronc.
    for (const piece of pieces) {
      const n = piece.q.length;
      const blendEnd = (join, atStart) => {
        if (!join) return;
        const target = pieces[join.pieceIdx];
        const tPt = target.q[join.idx];
        const endIdx = atStart ? 0 : n - 1;
        const ddx = tPt[0] - piece.q[endIdx][0];
        const ddy = tPt[1] - piece.q[endIdx][1];
        const dirDot = piece.qtx[endIdx] * target.qtx[join.idx] + piece.qty[endIdx] * target.qty[join.idx];
        const targetSlot = target.slot[join.idx] * (dirDot >= 0 ? 1 : -1);
        const dSlot = targetSlot - piece.slot[endIdx];
        const span = Math.min(5, n - 1);
        for (let k = 0; k <= span; k += 1) {
          const w = 1 - k / (span + 1);
          const idx = atStart ? k : n - 1 - k;
          piece.q[idx] = [piece.q[idx][0] + ddx * w, piece.q[idx][1] + ddy * w];
          piece.slot[idx] += dSlot * w;
        }
      };
      if (piece.joinStart || piece.joinEnd) {
        blendEnd(piece.joinStart, true);
        blendEnd(piece.joinEnd, false);
        const { tx: qtx, ty: qty } = computeTangents(piece.q, piece.closed);
        piece.qtx = qtx;
        piece.qty = qty;
      }
    }
  }

  // 4. Émission des features GeoJSON simplifiées et construction de l'index de segments.
  const features = [];
  const segGrids = new Map();

  for (const id of ids) {
    const { pieces } = lineData.get(id);
    const segGrid = new SpatialGrid(LOCATE_CELL_M);
    for (const piece of pieces) {
      for (const feat of buildPieceFeatures(piece, id, toLonLat)) {
        features.push(feat);
      }
      const n = piece.q.length;
      const segCount = piece.closed ? n : n - 1;
      for (let i = 0; i < segCount; i += 1) {
        const j = (i + 1) % n;
        const [ax, ay] = piece.q[i];
        const [bx, by] = piece.q[j];
        const len = Math.hypot(bx - ax, by - ay);
        if (len < 1e-4) continue;
        segGrid.add((ax + bx) / 2, (ay + by) / 2, {
          ax,
          ay,
          bx,
          by,
          stx: (bx - ax) / len,
          sty: (by - ay) / len,
          slotA: piece.slot[i],
          slotB: piece.slot[j],
          bundleA: piece.bundles[i],
          bundleB: piece.bundles[j],
        });
      }
    }
    segGrids.set(id, segGrid);
  }

  /** Trouve le segment le plus proche d'une ligne dans un rayon donné. */
  function findSegment(lineId, x, y, maxDist, fx, fy) {
    const grid = segGrids.get(lineId);
    if (!grid) return null;
    const maxD2 = maxDist * maxDist;
    const radius = Math.max(1, Math.ceil((maxDist + SAMPLE_M) / grid.cellSize));
    const hasHeading = fx != null;
    let best = null;
    let bestScore = Infinity;

    grid.forEachNear(x, y, radius, (seg) => {
      const hit = pointToSegment(x, y, seg.ax, seg.ay, seg.bx, seg.by);
      if (hit.d2 > maxD2) return;
      const dist = Math.sqrt(hit.d2);
      // Légère préférence pour la voie alignée avec le cap aux croisements perpendiculaires.
      const score = hasHeading ? dist + (1 - Math.abs(fx * seg.stx + fy * seg.sty)) * 8 : dist;
      if (score < bestScore) {
        bestScore = score;
        best = { seg, dist, ...hit };
      }
    });
    return best;
  }

  /**
   * Positionne un véhicule sur son couloir :
   * `slot` positif = à droite du cap, continu ; `snap` = déplacement [est, nord] en mètres
   * vers l'axe commun en laissant au plus 2 m de son côté.
   */
  function locate(lineId, coord, bearing) {
    const id = String(lineId);
    if (!segGrids.has(id) || !coord) return { slot: 0, snap: [0, 0] };

    const [x, y] = toLocal(coord);
    const hasBearing = typeof bearing === 'number' && Number.isFinite(bearing);
    let fx = null;
    let fy = null;
    if (hasBearing) {
      const rad = bearing * RAD;
      fx = Math.sin(rad);
      fy = Math.cos(rad);
    }

    const best = findSegment(id, x, y, LOCATE_MAX_M, fx, fy);
    if (!best) return { slot: 0, snap: [0, 0] };

    const { seg, dist, t, qx, qy } = best;
    let snapX = 0;
    let snapY = 0;
    if (dist > SNAP_KEEP_M) {
      const pull = (dist - SNAP_KEEP_M) / dist;
      snapX = (qx - x) * pull;
      snapY = (qy - y) * pull;
    }

    let slot = 0;
    if (hasBearing) {
      const interp = seg.slotA + (seg.slotB - seg.slotA) * t;
      const dirSign = fx * seg.stx + fy * seg.sty >= 0 ? 1 : -1;
      slot = interp * dirSign || 0;
    }

    return { slot, snap: [snapX, snapY] };
  }

  /** Repères d'arrêts de tram : un par faisceau distinct desservi par l'arrêt, posé sur l'axe. */
  function marks(stops) {
    const out = [];
    for (const stop of stops ?? []) {
      const tramLines = (stop.lines ?? [])
        .map(String)
        .filter((id) => segGrids.has(id))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      if (!tramLines.length) continue;

      const [sx, sy] = toLocal([stop.lon, stop.lat]);
      const done = new Set();

      for (const id of tramLines) {
        if (done.has(id)) continue;
        const best = findSegment(id, sx, sy, MARK_MAX_M, null, null);
        if (!best) continue;

        const { seg, t, qx, qy } = best;
        const bundle = t < 0.5 ? seg.bundleA : seg.bundleB;
        const bundleSet = new Set(bundle);
        for (const member of bundle) done.add(member);

        const [lon, lat] = toLonLat([qx, qy]);
        const bearing = ((Math.atan2(seg.stx, seg.sty) * 180) / Math.PI + 360) % 360;
        const servedLines = tramLines.filter((l) => bundleSet.has(l));
        out.push({
          id: stop.id,
          name: stop.name,
          lines: servedLines.length ? servedLines : [id],
          lon,
          lat,
          count: bundle.length,
          bearing: Math.round(bearing * 10) / 10,
        });
      }
    }
    return out;
  }

  return { features, marks, locate };
}
