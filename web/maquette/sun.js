// Position du soleil (algorithme de la NOAA, précis à une fraction de degré) et couleurs du ciel.
import { Color, MathUtils } from '../vendor/three/three.module.min.js';

const LON = 3.8797;
const LAT = 43.6086;
const rad = MathUtils.degToRad;
const deg = MathUtils.radToDeg;

/** Hauteur et azimut (depuis le nord, vers l'est) du soleil, en degrés. */
export function sunPosition(milliseconds) {
  const century = (milliseconds / 86_400_000 + 2_440_587.5 - 2_451_545) / 36_525;
  const mean = (280.46646 + century * 36_000.76983) % 360;
  const anomaly = rad(357.52911 + century * 35_999.05029);
  const center = 1.914602 * Math.sin(anomaly) + 0.019993 * Math.sin(2 * anomaly);
  const longitude = rad(mean + center - 0.00569);
  const tilt = rad(23.439291 - 0.0130042 * century);
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude));
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude));
  const sidereal = 280.46061837 + 360.98564736629 * century * 36_525 + LON;
  const angle = rad(sidereal) - ascension;
  const height = Math.asin(
    Math.sin(rad(LAT)) * Math.sin(declination)
    + Math.cos(rad(LAT)) * Math.cos(declination) * Math.cos(angle),
  );
  const azimuth = Math.atan2(
    -Math.sin(angle),
    Math.tan(declination) * Math.cos(rad(LAT)) - Math.sin(rad(LAT)) * Math.cos(angle),
  );
  return { height: deg(height), azimuth: (deg(azimuth) + 360) % 360 };
}

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris', hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
});

/** Jour (1er janvier = 0) et heure décimale à Montpellier. */
export function localTime(milliseconds) {
  const p = Object.fromEntries(clock.formatToParts(milliseconds).map((x) => [x.type, Number(x.value)]));
  const day = (Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(p.year, 0, 1)) / 86_400_000;
  return { year: p.year, day, hour: p.hour + p.minute / 60 };
}

/** Instant correspondant à un jour et une heure de Montpellier, heure d'été comprise. */
export function instant(year, day, hour) {
  const asUtc = Date.UTC(year, 0, 1) + (day * 24 + hour) * 3_600_000;
  const winter = asUtc - 3_600_000;
  const shift = localTime(winter).hour - hour;
  return Math.abs(shift) < 0.02 ? winter : winter - 3_600_000;
}

// Ambiances selon la hauteur du soleil : [hauteur, zénith, horizon, soleil, force du soleil,
// ciel diffus, force, sol diffus, nuit].
const MOODS = [
  [-14, '#070b16', '#1b2233', '#8fa6d8', 0.3, '#5f7099', 0.6, '#2a2620', 1],
  [-7, '#131d38', '#3d4560', '#8fa6d8', 0.12, '#7384ad', 0.62, '#38332f', 0.95],
  [-2, '#34486f', '#c08a72', '#ff9a5c', 0.05, '#92a3c8', 1.05, '#5a4a42', 0.6],
  [2, '#4a6a9a', '#eab387', '#ff9850', 2.2, '#a9b8d4', 1.35, '#86705f', 0.18],
  [9, '#4f82bb', '#e2d3bd', '#ffc589', 3.9, '#b6cae4', 1.4, '#a8937a', 0],
  [25, '#3f7dc0', '#c5d8e6', '#fff0da', 3.7, '#c4d6ea', 1.3, '#b8a68e', 0],
  [60, '#3576bd', '#bdd5e8', '#fff8ec', 3.7, '#c8daec', 1.3, '#c0b09a', 0],
];
const shades = MOODS.map((m) => m.map((v) => (typeof v === 'string' ? new Color(v) : v)));

/** Couleurs du ciel et des lumières pour une hauteur de soleil donnée. */
export function mood(height) {
  let next = shades.findIndex((m) => m[0] > height);
  if (next < 0) next = shades.length - 1;
  const [a, b] = [shades[Math.max(0, next - 1)], shades[next]];
  const t = a === b ? 0 : MathUtils.clamp((height - a[0]) / (b[0] - a[0]), 0, 1);
  const [, zenith, horizon, sun, sunForce, sky, skyForce, floor, night] = a.map((v, i) =>
    (v.isColor ? v.clone().lerp(b[i], t) : MathUtils.lerp(v, b[i], t)));
  return { zenith, horizon, sun, sunForce, sky, skyForce, floor, night };
}
