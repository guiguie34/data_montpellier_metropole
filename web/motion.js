// Suit la trajectoire calculée par le serveur (backend/motion.py), sans saut ni recul (sauf retour à quai).

const EARTH_M = 6_371_000;
const CATCH_UP_S = 5; // délai pour résorber un écart avec la trajectoire
const MAX_SPEED = 25; // m/s
const MIN_PACE = 0.35; // part de la vitesse prévue gardée par un véhicule affiché trop en avance
const JUMP_M = 400; // écart au-delà duquel on replace directement le véhicule

const radians = (degrees) => (degrees * Math.PI) / 180;

function meters([lon1, lat1], [lon2, lat2]) {
  const scale = Math.cos(radians((lat1 + lat2) / 2));
  return [EARTH_M * radians(lon2 - lon1) * scale, EARTH_M * radians(lat2 - lat1)];
}

const tracks = new WeakMap();

/** Voie orientée dans le sens de marche, avec la distance cumulée de chaque point. */
function trackOf(line, { path, backwards }) {
  if (!tracks.has(line)) tracks.set(line, new Map());
  const known = tracks.get(line);
  const key = `${path}${backwards ? '-' : '+'}`;
  if (!known.has(key)) {
    const points = backwards ? line.paths[path].toReversed() : line.paths[path];
    // Une boucle est doublée, comme côté serveur, pour pouvoir passer le raccord.
    const closed = Math.hypot(...meters(points[0], points.at(-1))) < 100;
    const all = closed ? [...points, ...points] : points;
    const starts = [0];
    for (let i = 1; i < all.length; i += 1) {
      starts.push(starts[i - 1] + Math.hypot(...meters(all[i - 1], all[i])));
    }
    known.set(key, { points: all, starts });
  }
  return known.get(key);
}

class Follower {
  constructor(track, motion) {
    this.track = track;
    this.motion = motion;
  }

  /** Distance sans le détour du tracé que cette course ne fait pas (`skip` : son début et sa fin). */
  short(distance) {
    const [start, end] = this.motion.skip ?? [0, 0];
    return distance > start ? Math.max(start, distance - end + start) : distance;
  }

  /** Distance et vitesse prévues à un instant donné. */
  target(time) {
    const { start, step, distances } = this.motion;
    const position = Math.max(0, Math.min((time - start) / step, distances.length - 1));
    const index = Math.min(Math.floor(position), distances.length - 2);
    const [from, to] = [distances[index], distances[index + 1]].map((distance) => this.short(distance));
    const gap = to - from;
    const isOver = position >= distances.length - 1;
    return { distance: from + gap * (position - index), speed: isOver ? 0 : gap / step };
  }

  advance(time, elapsed) {
    const { distance, speed } = this.target(time);
    // Après une pause (onglet masqué), rattraper le retard à l'écran n'aurait pas de sens.
    if (this.distance === undefined || elapsed > 2) {
      this.distance = distance;
      return;
    }
    const wanted = speed + (distance - this.distance) / CATCH_UP_S;
    if (this.motion.held) {
      // Retenu à quai alors qu'on le croyait reparti : il y revient, au lieu d'attendre plus loin.
      this.distance += Math.max(-MAX_SPEED, Math.min(wanted, MAX_SPEED)) * elapsed;
      return;
    }
    // Trop en avance, il ralentit et se laisse rattraper, sans se figer en pleine voie.
    this.distance += Math.max(speed * MIN_PACE, Math.min(wanted, MAX_SPEED)) * elapsed;
  }

  /** Position sur la voie, à `offset` mètres devant le véhicule. */
  place(offset = 0) {
    const { points, starts } = this.track;
    const [start, end] = this.motion.skip ?? [0, 0];
    const short = this.distance + offset;
    const distance = short > start ? short + end - start : short;
    let low = 0;
    let high = points.length - 2;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (starts[middle] <= distance) low = middle;
      else high = middle - 1;
    }
    const [from, to] = [points[low], points[low + 1]];
    const length = starts[low + 1] - starts[low];
    const share = length ? Math.max(0, Math.min(1, (distance - starts[low]) / length)) : 0;
    const [east, north] = meters(from, to);
    return {
      point: [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share],
      bearing: ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360,
    };
  }
}

/** Nouveau suivi, qui reprend là où le véhicule était affiché s'il est sur la même voie. */
export function follow(line, motion, previous, immediate, now) {
  const follower = new Follower(trackOf(line, motion), motion);
  if (!immediate && previous?.track === follower.track) {
    const isClose = Math.abs(previous.distance - follower.target(now).distance) < JUMP_M;
    if (isClose) follower.distance = previous.distance;
  }
  return follower;
}
