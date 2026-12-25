// Campus créatif ESMA (Mateo Arquitectura, 2021) : résidence blanche en L à fenêtres carrées sur un socle d'école en béton sombre, bloc est à terrain de sport.
// Contour BD TOPO, altitudes LiDAR HD ; rythme des façades d'après les élévations publiées et des photos de rue (Panoramax) ; détail du socle simplifié.
import { Atelier } from './atelier.js';
import { punched, rect, side, spread } from './trame.js';

const [WHITE, DARK, ROOF, G] = ['#e6e7e4', '#74777a', '#b9b9b4', 38.5];
const [BASE, TOP] = [48.6, 62];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.2 });
  // Rangées de la résidence : cinq étages de fenêtres carrées ; `from` pour n'en garder que le haut.
  const homes = (long, n, skip = 0) => Array.from({ length: 5 - skip }, (_, k) => [BASE + 0.75 + (k + skip) * 2.62, BASE + 2.3 + (k + skip) * 2.62, 1.75, spread(long, n, 0.6)]);
  const wide = (long, n, w = 4.2) => [[41.9, 43.7, w, spread(long, n, 0.8)], [45.4, 47.2, w, spread(long, n, 0.8)]];
  const doors = (long, n) => [38.9, 41, 2.6, spread(long, n, 1)];

  const west = rect(-40, -23.2, -24, 30.8);
  const north = rect(-24, 14.4, 45.4, 30.8);
  a.volume(west, G - 1, TOP, WHITE, { roof: ROOF }).volume(north, G - 1, TOP, WHITE, { roof: ROOF });
  // Ouest : 17 travées, deux rangs de fenêtres longues dessous. De gauche à droite vu de dehors : nord vers sud.
  punched(a, [-40, 30.8], [-40, -23.2], G - 1, TOP, WHITE, [doors(54, 12), ...wide(54, 9), ...homes(54, 17)]);
  punched(a, [-40, -23.2], [-24, -23.2], G - 1, TOP, WHITE, [doors(16, 3), ...wide(16, 2, 5), ...homes(16, 5)]);
  // Nord : 28 travées ; hall vitré au centre, mur sombre de l'auditorium à l'est.
  punched(a, [45.4, 30.8], [-40, 30.8], BASE, TOP, WHITE, homes(85.4, 28));
  punched(a, [45.4, 30.8], [15, 30.8], G - 1, BASE, DARK, []);
  punched(a, [15, 30.8], [-18, 30.8], G - 1, BASE, WHITE, [[38.8, 43.4, 6.6, spread(33, 4, 1.4), '#2f3b44'], [45.2, 47, 5.6, spread(33, 4, 1.4)]], { mullion: 4 });
  punched(a, [-18, 30.8], [-40, 30.8], G - 1, BASE, WHITE, [doors(22, 5), ...wide(22, 3, 5)]);
  punched(a, [45.4, 14.4], [45.4, 30.8], BASE, TOP, WHITE, homes(16.4, 5));
  punched(a, [45.4, 14.4], [45.4, 30.8], G - 1, BASE, DARK, []);
  // Cour : façades de la résidence au-dessus de la terrasse plantée.
  punched(a, [-24, 14.4], [45.4, 14.4], BASE, TOP, WHITE, homes(69.4, 23));
  punched(a, [-24, -23.2], [-24, 14.4], BASE, TOP, WHITE, homes(37.6, 12));

  // Socle de l'école sur cour, à deux bandeaux vitrés, et sa terrasse.
  a.volume(rect(-24, 5.4, 25.2, 14.4), G - 1, BASE, DARK, { roof: '#a9a58f' }).volume(rect(-24, -23.2, -20.2, 5.4), G - 1, BASE, DARK, { roof: '#8d9470' });
  a.curtain([-20.2, 5.4], [25.2, 5.4], G, 42.2, 18, 2, { glass: '#33424c', frame: '#8a8f92' });
  a.curtain([-20.2, 5.4], [25.2, 5.4], 44.2, 47.6, 30, 1, { glass: '#4b5c66', frame: '#8a8f92' });
  a.box([2.5, 4.9], 45, 0.5, 42.4, 43.1, '#a9685a');
  a.curtain([-20.2, -23.2], [-20.2, 5.4], G, 47.6, 10, 3, { glass: '#3a4852', frame: '#7b8083' });
  for (let i = 0; i < 16; i += 1) a.box([-21.5 + i * 2.95, 14], 1.5, 0.3, BASE, BASE + 2.2, '#a8704a'); // panneaux orangés derrière la terrasse
  for (let i = 0; i < 12; i += 1) a.box([-16 + i * 3.4, 9 + (i % 2) * 2.4], 2.4, 1, BASE, BASE + 0.9, i % 3 ? '#6b7c4f' : '#7f8c5e');

  // Bloc est : salles vitrées, toit débordant et terrain de sport grillagé.
  const hall = rect(25.2, -22.8, 45.6, 9);
  a.volume(hall, G - 1, 53, DARK, { roof: false }).volume(rect(25.2, 9, 45.4, 14.4), G - 1, 57.2, DARK, { roof: ROOF });
  a.volume(rect(24.3, -23.8, 46.5, 9.4), 53, 53.6, '#dfe0dc', { part: 'trim', roof: '#c7c7c1' });
  a.flat(rect(27.5, -20.5, 43.5, 5), 53.66, '#b56a60');
  for (const [low, high, rows] of [[41.8, 44.6, 1], [46.4, 52.4, 2]]) {
    a.curtain([25.2, -22.8], [45.6, -22.8], low, high, 10, rows, { glass: '#4a5b66', frame: '#a3a7a8' });
    a.curtain([45.6, -22.8], [45.6, 9], low, high, 14, rows, { glass: '#4a5b66', frame: '#a3a7a8' });
    a.curtain([25.2, 5.4], [25.2, -22.8], low, high, 13, rows, { glass: '#4a5b66', frame: '#a3a7a8' });
  }
  const court = rect(26.5, -21.8, 44.5, 6);
  court.forEach((p, i) => { // poteaux et lisses du grillage
    const { long, at } = side(p, court[(i + 1) % 4]);
    for (let s = 0; s < long; s += 3) { const [u, , z] = at(s, 0); a.box([u, -z], 0.1, 0.1, 53.6, 57, '#c9cccc'); }
    for (const y of [55.2, 57]) a.parts.trim.beam(at(0, y), at(long, y), 0.08, 0.08, '#c9cccc');
  });
  for (const [u, v, l, d] of [[-32, 24, 5, 3], [-32, 6, 3, 4], [-31, -12, 3, 6], [4, 23, 5, 2.4], [30, 23, 4, 3]]) a.box([u, v], l, d, TOP, TOP + 1.1, '#a5a6a2');
  for (const plan of [west, north]) plan.forEach((p, i) => { const { long, at } = side(p, plan[(i + 1) % 4]); a.parts.trim.beam(at(0, TOP + 0.15, 0.1), at(long, TOP + 0.15, 0.1), 0.35, 0.4, WHITE); });
  return a.done();
}
