// Temps de trajet de porte à porte, calculés dans le navigateur à partir des horaires prévus.
// Méthode : les passages d'arrêt en arrêt sont lus une seule fois, dans l'ordre de départ.

export const WALK = 62; // mètres à vol d'oiseau par minute : 4,5 km/h et 20 % de détours
const CHANGE_MIN = 1;
const FOOTPATH_M = 500;
const HORIZON_MIN = 150;
// Départs essayés autour de l'heure choisie : quelques-uns pour une moyenne, chaque minute
// pour partir juste à temps.
const AROUND = [-14, -10, -6, -2, 2, 6, 10, 14];
const EVERY_MINUTE = Array.from({ length: 30 }, (_, i) => i - 15);

/**
 * Rangs des passages dans l'ordre des minutes de départ. On compte les passages de chaque minute au lieu de les
 * comparer deux à deux ; une même course garde ses arrêts dans l'ordre, même à la même minute.
 */
function byMinute(dep) {
  let [first, last] = [Infinity, -Infinity];
  for (const minute of dep) { if (minute < first) first = minute; if (minute > last) last = minute; }
  const next = new Int32Array(dep.length ? last - first + 2 : 0);
  for (const minute of dep) next[minute - first + 1] += 1;
  for (let m = 1; m < next.length; m += 1) next[m] += next[m - 1];
  const order = new Int32Array(dep.length);
  for (let i = 0; i < dep.length; i += 1) { order[next[dep[i] - first]] = i; next[dep[i] - first] += 1; }
  return order;
}

export class Journeys {
  /** `stations` : [{ x, y, tram }] en mètres. `isTram` dit si une ligne est un tram. */
  constructor({ patterns, trips }, stations, isTram) {
    this.stations = stations;
    this.patterns = patterns;
    this.trips = trips;
    const count = trips.reduce((sum, trip) => sum + trip.length - 2, 0);
    const [dep, arr, from, to, trip] = Array.from({ length: 5 }, () => new Int32Array(count));
    let n = 0;
    trips.forEach(([pattern, start, ...gaps], index) => {
      const { stops } = patterns[pattern];
      let time = start;
      gaps.forEach((gap, i) => {
        dep[n] = time; time += gap; arr[n] = time;
        from[n] = stops[i]; to[n] = stops[i + 1]; trip[n] = index;
        n += 1;
      });
    });
    const order = byMinute(dep);
    const sorted = (values) => {
      const result = new Int32Array(count);
      for (let i = 0; i < count; i += 1) result[i] = values[order[i]];
      return result;
    };
    Object.assign(this, { dep: sorted(dep), arr: sorted(arr), from: sorted(from), to: sorted(to), trip: sorted(trip) });
    this.tripIsTram = Uint8Array.from(trips, ([pattern]) => isTram(patterns[pattern].line));

    this.near = stations.map((a, i) => {
      const around = [];
      for (let j = 0; j < stations.length; j += 1) {
        const [dx, dy] = [a.x - stations[j].x, a.y - stations[j].y];
        if (i === j || Math.abs(dx) >= FOOTPATH_M || Math.abs(dy) >= FOOTPATH_M) continue;
        const gap = Math.hypot(dx, dy);
        if (gap < FOOTPATH_M) around.push([j, gap / WALK]);
      }
      return around;
    });
    this.boarded = new Int32Array(trips.length); // passage où l'on est monté, plus un
    this.arrive = new Float32Array(stations.length);
    this.ready = new Float32Array(stations.length);
  }

  /** Un départ à la minute `start`. `steps`, s'il est donné, garde de quoi retracer les trajets. */
  leave(x, y, start, tramOnly, steps = null) {
    const { dep, arr, from, to, trip, boarded, arrive, ready, near, stations, tripIsTram } = this;
    boarded.fill(0);
    stations.forEach((s, i) => { arrive[i] = ready[i] = start + Math.hypot(s.x - x, s.y - y) / WALK; });
    let low = 0;
    let high = dep.length;
    while (low < high) { const middle = (low + high) >> 1; if (dep[middle] < start) low = middle + 1; else high = middle; }
    for (let c = low; c < dep.length && dep[c] < start + HORIZON_MIN; c += 1) {
      const t = trip[c];
      if (tramOnly && !tripIsTram[t]) continue;
      if (!boarded[t]) {
        if (ready[from[c]] > dep[c]) continue;
        boarded[t] = c + 1;
      }
      const stop = to[c];
      if (arr[c] >= arrive[stop]) continue;
      arrive[stop] = arr[c];
      ready[stop] = Math.min(ready[stop], arr[c] + CHANGE_MIN);
      if (steps) steps[stop] = { from: from[boarded[t] - 1], trip: t };
      for (const [other, walk] of near[stop]) {
        if (arr[c] + walk < arrive[other]) {
          arrive[other] = arr[c] + walk;
          ready[other] = Math.min(ready[other], arr[c] + walk);
          if (steps) steps[other] = { from: stop };
        }
      }
    }
    return arrive;
  }

  /**
   * Minutes jusqu'à chaque arrêt autour de l'heure `hour`. Sans `wait`, on part juste à temps : c'est
   * le trajet le plus court de la demi-heure, correspondances comprises. Avec, une moyenne.
   */
  minutes(x, y, hour, tramOnly, wait) {
    if (!wait) {
      const best = new Float32Array(this.stations.length).fill(Infinity);
      for (const shift of EVERY_MINUTE) {
        const start = Math.round(hour * 60) + shift;
        const arrive = this.leave(x, y, start, tramOnly);
        for (let i = 0; i < best.length; i += 1) best[i] = Math.min(best[i], arrive[i] - start);
      }
      return best;
    }
    const around = AROUND;
    const total = new Float32Array(this.stations.length);
    for (const shift of around) {
      const start = hour * 60 + shift;
      this.leave(x, y, start, tramOnly).forEach((time, i) => { total[i] += (time - start) / around.length; });
    }
    return total;
  }

  /** Le trajet type vers un arrêt : étapes { line, stops } en véhicule, ou à pied sans `line`. */
  path(x, y, hour, tramOnly, wait, target, usual) {
    let best = null;
    for (const shift of wait ? AROUND : EVERY_MINUTE) {
      const steps = [];
      const start = wait ? hour * 60 + shift : Math.round(hour * 60) + shift;
      const gap = Math.abs(this.leave(x, y, start, tramOnly, steps)[target] - start - usual);
      if (!best || gap < best.gap) best = { gap, steps };
    }
    const legs = [];
    for (let stop = target, guard = 0; best.steps[stop] && guard < 20; guard += 1) {
      const { from, trip } = best.steps[stop];
      if (trip === undefined) legs.unshift({ stops: [from, stop] });
      else {
        const { line, stops } = this.patterns[this.trips[trip][0]];
        let end = stops.lastIndexOf(stop);
        let first = stops.lastIndexOf(from, end - 1);
        if (first < 0) { first = stops.indexOf(from); end = stops.indexOf(stop, first); }
        legs.unshift({ line, stops: stops.slice(first, end + 1) });
      }
      stop = from;
    }
    return legs;
  }
}
