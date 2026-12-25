// Campus Anima (François Fontès et TSA) — À VENIR, ouverture annoncée pour septembre 2027.
// Emprise et hauteur BD TOPO du chantier de 2025 ; pierre, résille, loggia, pins et mur végétal d'après la vue d'architecte du projet.
// La vue ne montre que deux façades : les autres sont supposées, et le bâtiment livré pourra différer.
import { Atelier } from './atelier.js';

const [STONE, WINDOW, MESH, GREEN, G, TOP] = ['#cbb596', '#54646e', '#e6eaec', '#5f8a4c', 24, 48.6];

export function build() {
  const a = new Atelier({ stone: true, glow: 0.14 });
  const line = (from, to) => {
    const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const [x, y] = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
    return { long, turn: Math.atan2(y, x) * 57.29578, at: (d, out) => [from[0] + x * d + y * out, from[1] + y * d - x * out] };
  };
  // Pierre percée de fenêtres étroites, décalées d'un étage à l'autre ; `skip` : intervalles laissés à la résille ou à la loggia.
  const skin = (from, to, skip = [], low = G) => {
    const { long, turn, at } = line(from, to);
    for (let k = 0; k < 7; k += 1) {
      const y = low + 1 + k * 3.45;
      if (y + 2.6 > TOP) break;
      for (let d = 1.3, i = 0; d < long - 1; i += 1) {
        const r = ((i * 37 + k * 53) % 17) / 17;
        const w = 0.6 + r * 0.55;
        if (!skip.some(([p, q, s = 0, t = 99]) => d > p - 0.8 && d < q + 0.8 && y + 2 > s && y < t)) a.box(at(d, 0.03), w, 0.1, y + (r > 0.7 ? 0.7 : 0), y + 2.3, WINDOW, { turn }).box(at(d, 0.12), w + 0.2, 0.26, y + 2.3, y + 2.42, '#a08c70', { turn });
        d += 1.7 + r * 1.9;
      }
    }
    a.box(at(long / 2, 0.06), long, 0.14, low + 7, low + 7.25, '#8d7a60', { turn });
  };
  const mesh = (from, to, low = G, high = TOP + 1) => { // tôle perforée, lue comme une trame serrée
    const { long } = line(from, to);
    a.curtain(from, to, low, high, Math.max(2, Math.round(long / 0.8)), Math.round((high - low) / 1.2), { glass: '#cfd8dc', frame: MESH, wide: 0.3, part: 'trim' });
  };
  const block = (plan, attic) => { a.volume(plan, 19.5, TOP, STONE, { roof: '#a9a58d' }); a.volume(attic, TOP, 52.8, '#c9b89d', { roof: '#c5bfae' }); };
  // Trois corps : ouest, sud, nord ; le retour sud ferme la cour.
  const [west, south, north] = [
    [[92.7, -64], [109.3, -64], [109.5, -28.4], [92.5, -28]], [[92.4, -90.3], [173.4, -91], [172.6, -72.4], [146.6, -73.1], [109, -73.1], [108.4, -64.2], [92.6, -64.2]], [[122.5, -49.7], [172.1, -49.8], [172.4, -30.1], [122.4, -29.6]],
  ];
  block(west, [[95.5, -62], [106.5, -62], [106.7, -31.4], [95.5, -31]]);
  block(south, [[97, -87], [169, -87.6], [169, -76], [110, -76], [106, -70], [97, -70]]);
  block(north, [[125.6, -46.6], [169, -46.8], [169, -33.2], [125.6, -32.6]]);
  a.volume([[146.9, -73.2], [172.4, -73.2], [172.1, -49.6], [146.9, -49.6]], 19.5, 31, STONE, { roof: '#8fa27a' });
  // Façade ouest, sur le parvis de la passerelle : loggia et bandes de résille.
  skin([92.5, -28], [92.7, -64], [[0, 6], [14, 23, 32, 42], [32, 37]]);
  mesh([92.5, -28], [92.55, -34]); mesh([92.65, -60.6], [92.6, -66.6]);
  skin([92.6, -64.2], [92.4, -90.3], [[0, 3]]);
  a.box([92.4, -46.5], 0.5, 9, 32, 42, '#77694f').box([92.05, -46.5], 0.6, 9, 32, 32.8, GREEN);
  for (const v of [-41.8, -51.2]) a.box([92.1, v], 0.9, 0.35, 31.6, 42.2, '#f0ece2');
  // Façade nord : résille d'angle, entrée vitrée, puis faille végétale et passerelle vers le corps nord.
  mesh([98, -28.15], [92.5, -28]);
  skin([109.5, -28.4], [98, -28.15], [[0, 9, 0, 32]]);
  a.curtain([109, -28.3], [99.4, -28.1], G, G + 6.4, 8, 2, { glass: '#d5b98d', frame: '#6d5a45', wide: 0.14, part: 'lit' });
  skin([172.4, -30.1], [122.4, -29.6], [[21, 25]]); mesh([151.4, -29.9], [147.4, -29.85]);
  const leafy = (from, to) => { // mur végétal : touffes serrées
    const { long, turn, at } = line(from, to);
    for (let d = 0.6; d < long; d += 1.2) for (let y = G; y < TOP - 0.5; y += 1.5) { const r = ((d * 31 + y * 17) % 7) / 7; a.box(at(d, 0.2 + r * 0.25), 1.35, 0.5 + r * 0.5, y, y + 1.6, r > 0.6 ? '#7aa35c' : r > 0.3 ? GREEN : '#4d7540', { turn }); }
  };
  leafy([109.4, -49], [109.5, -28.4]); leafy([122.4, -29.6], [122.5, -49.7]);
  a.box([116, -38], 13, 2.4, 38, 38.4, '#d8d4c8').box([116, -36.9], 13, 0.12, 38.4, 39.5, MESH).box([116, -39.1], 13, 0.12, 38.4, 39.5, MESH);
  // Autres façades, supposées de même écriture.
  skin([92.4, -90.3], [173.4, -91], [[27, 32], [56, 61]], 23); mesh([119.4, -90.55], [124.4, -90.6], 22); mesh([148.4, -90.8], [153.4, -90.85], 22);
  skin([173.4, -91], [172.6, -72.4]); skin([172.1, -49.8], [172.4, -30.1]);
  skin([122.5, -49.7], [172.1, -49.8]); skin([146.6, -73.1], [109, -73.1]);
  // Terrasses plantées de pins parasols.
  const pines = [[94.2, -30.5], [94.1, -40], [94.2, -52], [94.2, -60], [94.4, -74], [94.4, -85], [101, -29.6], [107.6, -30], [108, -45], [124, -31], [133, -31.2], [142, -31.3], [155, -31.5], [165, -31.7], [170.6, -40], [124, -47], [110, -89], [128, -89.2], [146, -89.4], [163, -89.6], [171, -82]];
  pines.forEach(([u, v], i) => {
    const h = 3 + (i % 4) * 0.7;
    a.round([u, v], [[0.14, TOP], [0.1, TOP + h]], '#8a6f55', { sides: 6 });
    a.round([u, v], [[0.3, TOP + h - 0.3], [1.7 + (i % 3) * 0.4, TOP + h + 0.4], [1.5, TOP + h + 1.1], [0.05, TOP + h + 1.6]], i % 2 ? '#5d8748' : '#6c9652', { sides: 10, part: 'trim' });
    a.box([u + 1.4, v], 2.4, 1.1, TOP, TOP + 0.8, GREEN);
  });
  return a.done();
}
