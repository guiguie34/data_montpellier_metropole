// Rames de Montpellier : une fiche de mesures par modèle, une livrée par rame, et leur miniature.
// La maquette 3D (maquette/rames.js) part des mêmes fiches et des mêmes livrées.
// Mesures relevées sur des profils à l'échelle ; formes des nez d'après des photos.
// Les livrées sont des dessins originaux, dans l'esprit des vraies, sans les reproduire.
import { busDrawing, knowsBus } from './bus.js';

export const SHEET_WIDTH = 28; // m ; largeur de l'image où sont rangés les flancs des modules, pour la maquette
const ROW_HEIGHT = 3.75; // m
export const TURNS = 14; // points sur un demi-nez
export const TOP = 3.55; // m ; hauteur peinte

const scaled = (scale, list) => list.map((item) => (Array.isArray(item) ? scaled(scale, item) : item / scale));

/** Module décrit en pixels du profil : longueur, portes [début, fin, vantaux], fenêtres, roues. */
const piece = (scale, length, doors, windows, wheels = []) => ({
  length: length / scale,
  doors: doors.map(([from, to, leaves = 2]) => [from / scale, to / scale, leaves]),
  windows: scaled(scale, windows),
  wheels: scaled(scale, wheels),
});

// Section : [hauteur, demi-largeur, recul du nez]. `round` : 1 pour un nez ovale, moins pour un nez carré.
// `nose` : longueur galbée ; au-delà, les flancs sont droits.
const MODELS = {
  'Citadis 401': (() => {
    const k = 26.8;
    const cab = piece(k, 344, [[52, 73, 1], [201, 244], [280, 323]], [[81, 135], [137, 193], [250, 275]], [110, 161]);
    const bogie = piece(k, 122, [], [[21, 60], [62, 101]], [36, 86]);
    return {
      cars: [cab, bogie, piece(k, 164, [[20, 63], [101, 144]], [[70, 94]]), bogie, cab],
      bogies: [1, 3], pantograph: 2, nose: 1.88, round: 0.55, front: 'pillars',
      section: [[0.26, 1.2, 0.34], [0.4, 1.3, 0.12], [0.8, 1.325, 0], [1.06, 1.325, 0.1], [1.4, 1.32, 0.29], [1.8, 1.31, 0.5],
        [2.2, 1.3, 0.72], [2.57, 1.28, 0.93], [2.9, 1.24, 1.1], [3.15, 1.18, 1.23], [3.35, 1.08, 1.38], [3.5, 0.94, 1.55]],
    };
  })(),
  'Citadis 302': (() => {
    const k = 27.9;
    const cab = piece(k, 202, [[62, 90, 1]], [[95, 141], [143, 189]], [114, 167]);
    const middle = piece(k, 179, [[10, 57], [111, 160]], [[61, 108]]);
    return {
      cars: [cab, middle, piece(k, 145, [], [[22, 71], [73, 122]], [46, 98]), middle, cab],
      bogies: [2], pantograph: 2, nose: 2.12, round: 0.95, front: 'drops',
      section: [[0.25, 1.05, 0.8], [0.36, 1.2, 0.5], [0.5, 1.28, 0.28], [0.75, 1.32, 0.1], [1.1, 1.325, 0], [1.4, 1.325, 0.1],
        [1.8, 1.32, 0.28], [2.2, 1.31, 0.5], [2.6, 1.29, 0.74], [2.9, 1.25, 0.93], [3.15, 1.18, 1.14], [3.33, 1.08, 1.36], [3.46, 0.95, 1.62]],
    };
  })(),
  'Citadis 402': (() => {
    const k = 29.93;
    const cab = piece(k, 212, [[71, 98, 1]], [[105, 149], [151, 199]], [124, 177]);
    const middle = piece(k, 182, [[11, 59], [115, 164]], [[63, 110]]);
    const bogie = piece(k, 139, [], [[24, 69], [71, 116]], [46, 93]);
    return {
      cars: [cab, middle, bogie, piece(k, 191, [[11, 59], [132, 180]], [[64, 127]]), bogie, middle, cab],
      bogies: [2, 4], pantograph: 3, nose: 2.28, round: 0.78, front: 'visor',
      section: [[0.27, 1.18, 0.38], [0.42, 1.29, 0.13], [0.67, 1.325, 0], [0.9, 1.325, 0.05], [1.1, 1.325, 0.18], [1.4, 1.325, 0.37],
        [1.8, 1.32, 0.6], [2.2, 1.31, 0.82], [2.6, 1.29, 1.03], [2.9, 1.25, 1.18], [3.15, 1.19, 1.3], [3.35, 1.1, 1.46], [3.48, 0.98, 1.72]],
    };
  })(),
  'Urbos 100X': (() => {
    const cab = { length: 8.2, doors: [[2.74, 4.3, 2]], windows: [[4.55, 5.88], [6.1, 7.42]], wheels: [5, 6.9] };
    const middle = { length: 6.1, doors: [[0.76, 2.32, 2], [3.72, 5.28, 2]], windows: [[2.6, 3.46]], wheels: [] };
    const bogie = { length: 4.5, doors: [], windows: [[0.76, 2.08], [2.36, 3.68]], wheels: [1.3, 3.2] };
    return {
      cars: [cab, middle, bogie, middle, bogie, middle, cab],
      bogies: [2, 4], pantograph: 3, nose: 2.55, round: 0.8, front: 'bubble',
      section: [[0.28, 1.22, 0.3], [0.42, 1.29, 0.1], [0.62, 1.32, 0], [0.85, 1.325, 0.04], [1.05, 1.325, 0.17],
        [1.4, 1.325, 0.37], [1.8, 1.325, 0.6], [2.2, 1.325, 0.84], [2.6, 1.32, 1.09], [2.9, 1.29, 1.29],
        [3.15, 1.24, 1.48], [3.35, 1.16, 1.68], [3.48, 1.06, 1.92]],
    };
  })(),
};
export const BELLOWS = 0.32; // demi-soufflet au bout de chaque module

export const knows = (model) => model in MODELS;

/** Demi-contour du nez à une hauteur, du milieu de la face avant jusqu'au flanc droit. */
export function noseLine({ nose, round }, [, half, inset]) {
  return Array.from({ length: TURNS + 1 }, (_, i) => {
    const angle = (i / TURNS) * (Math.PI / 2);
    return [inset + (nose - inset) * (1 - Math.cos(angle) ** round), half * Math.sin(angle) ** round];
  });
}

const plans = new Map();

/** Rangement des modules dans l'image, et longueur développée du nez. */
export function planOf(model) {
  if (plans.has(model)) return plans.get(model);
  const spec = MODELS[model];
  const line = noseLine(spec, spec.section.find(([height]) => height >= 1.4));
  const wrap = [0];
  for (let i = 1; i <= TURNS; i += 1) {
    wrap.push(wrap[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  }
  let [left, row, start] = [0, 0, 0];
  const cars = spec.cars.map((car, i) => {
    const kind = i === 0 ? 'head' : i === spec.cars.length - 1 ? 'tail' : 'middle';
    const width = car.length + (kind === 'middle' ? 0 : wrap[TURNS] - spec.nose);
    if (left + width + 0.2 > SHEET_WIDTH) [left, row] = [0, row + 1];
    const placed = { ...car, kind, width, left: left + 0.06, top: row * ROW_HEIGHT + 0.06, start, index: i };
    left += width + 0.2;
    start += car.length;
    return placed;
  });
  const plan = { ...spec, cars, wrap, front: spec.front, noseWrap: wrap[TURNS], total: start, height: (row + 1) * ROW_HEIGHT + 0.5 };
  plans.set(model, plan);
  return plan;
}

export const unrolled = (plan, car, x) => (car.kind === 'middle' ? x : x - plan.nose + plan.noseWrap);

// ---------- Livrées ----------

function dice(seed) {
  let state = seed;
  return () => {
    state = (state * 16_807) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

/** Feuillage : lianes fines, petites fleurs, grosses feuilles, rameaux émeraude et traits rouges. */
function foliage(pen, width, height, random) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  pen.lineCap = 'round';
  pen.lineJoin = 'round';
  const flower = (x, y, r) => {
    pen.fillStyle = pick(['#a9c878', '#8db55c', '#bcd392', '#79a34f']);
    const petals = 5 + Math.floor(random() * 3);
    for (let i = 0; i < petals; i += 1) {
      const angle = (i / petals) * Math.PI * 2 + random();
      pen.beginPath();
      pen.arc(x + Math.cos(angle) * r * 0.6, y + Math.sin(angle) * r * 0.6, r * 0.5, 0, 7);
      pen.fill();
    }
    pen.fillStyle = pick(['#2f4a20', '#3f5e27']);
    pen.beginPath();
    pen.arc(x, y, r * 0.36, 0, 7);
    pen.fill();
  };
  for (let vine = 0; vine < width * 9; vine += 1) {
    let [x, y, angle] = [random() * width, random() * height, random() * 7];
    pen.strokeStyle = pick(['#4c4a30', '#5d5b3a', '#3c4a2c']);
    pen.lineWidth = 0.014 + random() * 0.014;
    const buds = [];
    pen.beginPath();
    pen.moveTo(x, y);
    for (let step = 0; step < 12; step += 1) {
      angle += (random() - 0.5) * 1.9;
      const [cx, cy] = [x + Math.cos(angle) * 0.1, y + Math.sin(angle) * 0.1];
      angle += (random() - 0.5) * 1.2;
      [x, y] = [cx + Math.cos(angle) * 0.1, cy + Math.sin(angle) * 0.1];
      pen.quadraticCurveTo(cx, cy, x, y);
      if (step % 2) buds.push([x, y]);
    }
    pen.stroke();
    for (const [bx, by] of buds) flower(bx, by, 0.045 + random() * 0.055);
  }
  for (let i = 0; i < width * 4.2; i += 1) {
    // Feuille ronde et lobée, éclairée d'un côté.
    const [x, y, r] = [random() * width, random() * height, 0.1 + random() * 0.14];
    const [light, dark] = pick([['#9cc25a', '#2c5a22'], ['#6f9f45', '#1d4a25'], ['#c3cf6a', '#567a2c']]);
    const shade = pen.createRadialGradient(x - r * 0.4, y - r * 0.4, r * 0.1, x, y, r * 1.25);
    shade.addColorStop(0, light);
    shade.addColorStop(1, dark);
    pen.fillStyle = shade;
    pen.beginPath();
    for (let a = 0; a <= 6.4; a += 0.2) {
      const edge = r * (1 + 0.16 * Math.sin(a * 5 + i));
      pen.lineTo(x + Math.cos(a) * edge, y + Math.sin(a) * edge);
    }
    pen.fill();
  }
  for (let i = 0; i < width * 2.1; i += 1) {
    // Rameau émeraude à digitations.
    const [x, y, lean] = [random() * width, random() * height, random() * 7];
    pen.strokeStyle = pick(['#0f7f4a', '#14935a', '#0c5f3c']);
    for (let finger = -2; finger <= 2; finger += 1) {
      const angle = lean + finger * 0.42;
      const reach = 0.24 + random() * 0.2;
      pen.lineWidth = 0.05 + random() * 0.03;
      pen.beginPath();
      pen.moveTo(x, y);
      pen.quadraticCurveTo(x + Math.cos(lean) * reach * 0.6, y + Math.sin(lean) * reach * 0.6, x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
      pen.stroke();
    }
  }
  for (let i = 0; i < width * 0.9; i += 1) {
    const [x, y, lean] = [random() * width, random() * height, random() * 3];
    pen.strokeStyle = '#c22f1f';
    pen.lineWidth = 0.028;
    pen.beginPath();
    pen.ellipse(x, y, 0.24, 0.07, lean, 0.4, 5.6);
    pen.stroke();
  }
}

const pickFrom = (random) => (list) => list[Math.floor(random() * list.length)];

/** Hirondelles blanches en vol, au-dessus et au-dessous des fenêtres. */
function swallows(pen, width, height, random) {
  const shade = pen.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, '#1748bd');
  shade.addColorStop(1, '#2b66e0');
  pen.fillStyle = shade;
  pen.fillRect(-0.1, 0, width + 0.2, height + 0.2);
  pen.fillStyle = '#fff';
  for (const [base, step] of [[3.02, 1.05], [0.78, 1.5]]) {
    for (let x = (base < 1 ? 1.5 : 0.5) + random() * 0.4; x < width; x += step * (0.8 + random() * 0.4)) {
      pen.save();
      pen.translate(x, base + (random() - 0.5) * 0.24);
      pen.rotate((random() - 0.5) * 2.4);
      pen.scale(random() < 0.5 ? -0.21 : 0.21, 0.21);
      pen.beginPath(); // ailes en faux, corps effilé, queue fourchue
      pen.moveTo(1, 0.1);
      pen.quadraticCurveTo(0.55, 0.3, 0.3, 0.22);
      pen.quadraticCurveTo(0.2, 0.9, -0.5, 1.25);
      pen.quadraticCurveTo(-0.1, 0.7, -0.12, 0.12);
      pen.quadraticCurveTo(-0.6, 0.1, -1.15, 0.36);
      pen.quadraticCurveTo(-0.8, 0.02, -0.62, -0.03);
      pen.quadraticCurveTo(-0.85, -0.12, -1.2, -0.32);
      pen.quadraticCurveTo(-0.6, -0.26, -0.12, -0.12);
      pen.quadraticCurveTo(-0.05, -0.7, -0.35, -1.2);
      pen.quadraticCurveTo(0.35, -0.8, 0.34, -0.12);
      pen.closePath();
      pen.fill();
      pen.restore();
    }
  }
}

/** Semis serré de grosses fleurs rondes, rouges, vertes et jaunes. */
function flowers(pen, width, height) {
  pen.fillStyle = '#f0702c';
  pen.fillRect(-0.1, 0, width + 0.2, height + 0.2);
  const colors = ['#e0261c', '#f6c915', '#35a835'];
  const step = 0.44;
  for (let row = -1; row * step * 0.8 < height + 0.4; row += 1) {
    for (let column = -1; column * step < width + 0.5; column += 1) {
      const [x, y] = [(column + (row % 2 ? 0.5 : 0)) * step, row * step * 0.8];
      pen.fillStyle = colors[(((column + row * 2) % 3) + 3) % 3];
      for (let petal = 0; petal < 6; petal += 1) {
        const angle = (petal / 6) * Math.PI * 2 + row;
        pen.beginPath();
        pen.arc(x + Math.cos(angle) * 0.13, y + Math.sin(angle) * 0.13, 0.082, 0, 7);
        pen.fill();
      }
      pen.beginPath();
      pen.arc(x, y, 0.13, 0, 7);
      pen.fill();
      pen.fillStyle = '#ff9a5c';
      pen.beginPath();
      pen.arc(x, y, 0.06, 0, 7);
      pen.fill();
    }
  }
}

/** Or patiné, couvert de rinceaux bruns et clairs. */
function gold(pen, width, height, random) {
  const pick = pickFrom(random);
  const shade = pen.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, '#9c7326');
  shade.addColorStop(0.45, '#c9a04a');
  shade.addColorStop(1, '#d9ba6c');
  pen.fillStyle = shade;
  pen.fillRect(-0.1, 0, width + 0.2, height + 0.2);
  pen.lineCap = 'round';
  for (let i = 0; i < width * 95; i += 1) {
    const [x, y, size, spin] = [random() * width, random() * height, 0.07 + random() * 0.17, random() < 0.5 ? -1 : 1];
    const from = random() * 7;
    pen.strokeStyle = pick(['#5b3a12', '#74501c', '#8d6526', '#efd68e', '#f6e6b0']);
    pen.lineWidth = 0.014 + random() * 0.026;
    pen.beginPath();
    for (let t = 0; t <= 1; t += 0.08) {
      const [reach, angle] = [size * (1 - t * 0.85), from + spin * t * 7.5];
      pen.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
    }
    pen.stroke();
  }
}

// Une dominante par module, de l'avant à l'arrière.
const REEF = [
  ['#7a2436', '#d2552c', '#e9b23a'], ['#d08a1e', '#f2cf3c', '#8d3a63'], ['#7b2f6a', '#a9c63a', '#e8de6a'],
  ['#5b2352', '#2f7f45', '#cf8f2c'], ['#1f6b42', '#7fb84a', '#e3d458'], ['#2a7fa8', '#7cc6d8', '#c9414a'], ['#2f4f9c', '#7d5aa8', '#48a7c4'],
];

/** Fonds marins : algues, étoiles, coraux et bulles, la couleur changeant à chaque module. */
function reef(pen, width, height, random, index) {
  const pick = pickFrom(random);
  const tones = REEF[index % REEF.length];
  const shade = pen.createLinearGradient(0, 0, width, height);
  tones.forEach((tone, i) => shade.addColorStop(i / 2, tone));
  pen.fillStyle = shade;
  pen.fillRect(-0.1, 0, width + 0.2, height + 0.2);
  const inks = [...tones, '#f4e9c8', '#2a1430', '#d6357a', '#1fa39a', '#f08a2c'];
  pen.lineCap = 'round';
  for (let i = 0; i < width * 20; i += 1) {
    let [x, y, angle] = [random() * width, random() * height, random() * 7];
    pen.strokeStyle = pick(inks);
    pen.lineWidth = 0.03 + random() * 0.07;
    pen.globalAlpha = 0.85;
    pen.beginPath();
    pen.moveTo(x, y);
    for (let step = 0; step < 7; step += 1) {
      angle += (random() - 0.5) * 2;
      x += Math.cos(angle) * 0.13;
      y += Math.sin(angle) * 0.1;
      pen.lineTo(x, y);
    }
    pen.stroke();
  }
  pen.globalAlpha = 1;
  for (let i = 0; i < width * 8; i += 1) {
    const [x, y, size, turn] = [random() * width, random() * height, 0.1 + random() * 0.14, random() * 7];
    pen.fillStyle = pick(inks);
    pen.beginPath(); // étoile de mer
    for (let a = 0; a <= 20; a += 1) {
      const reach = size * (a % 4 === 0 ? 1.25 : a % 2 ? 0.7 : 0.42);
      pen.lineTo(x + Math.cos(turn + (a / 20) * Math.PI * 2) * reach, y + Math.sin(turn + (a / 20) * Math.PI * 2) * reach);
    }
    pen.fill();
  }
  for (let i = 0; i < width * 40; i += 1) {
    pen.fillStyle = pick(inks);
    pen.beginPath();
    pen.arc(random() * width, random() * height, 0.02 + random() * 0.04, 0, 7);
    pen.fill();
  }
}

export const plain = (color) => (pen, width, height) => {
  pen.fillStyle = color;
  pen.fillRect(-0.1, 0, width + 0.2, height + 0.2);
};

const LIVERIES = {
  swallows, flowers, gold, reef,
  foliage(pen, width, height, random, index, cab, noseWrap) {
    plain('#f4f6f1')(pen, width, height);
    foliage(pen, width, height, random);
    if (cab) foliage(pen, noseWrap, 1, random); // le bas du nez, le plus en vue
  },
  white: plain('#eaf4f5'),
  black: plain('#17191d'),
};

// ---------- Vitres, portes et faces avant ----------

const rounded = (pen, x, y, w, h, r) => {
  pen.beginPath();
  pen.roundRect(x, y, w, h, r);
  pen.fill();
};

const blob = (pen, [start, ...curves], color) => {
  pen.fillStyle = color;
  pen.beginPath();
  pen.moveTo(...start);
  for (const curve of curves) curve.length === 2 ? pen.lineTo(...curve) : pen.bezierCurveTo(...curve);
  pen.closePath();
  pen.fill();
};

/** Faces avant, déroulées du milieu du pare-brise (0) au début du flanc (w). */
const FRONTS = {
  // Citadis 401 : vitres planes, séparées par un montant à la couleur de la rame.
  pillars: (w) => ({
    black: [[[-0.1, 1.06], [0.98, 1.08], [0.86, 3.02], [-0.1, 3.06]]],
    pane: [[-0.1, 1.12], [0.92, 1.13], [0.81, 2.7], [-0.1, 2.72]],
    side: [[1.16, 1.08], [w - 0.32, 1.1], [w - 0.05, 1.75], [w - 0.05, 2.58], [1.08, 2.6]],
    lamps: [[0.6, 0.84, 0.3, 0.13]],
  }),
  // Citadis 302 : deux grandes gouttes, l'une devant, l'autre de côté.
  drops: (w) => ({
    black: [[[-0.1, 0.98], [0.5, 0.98, 0.84, 1.08, 0.86, 1.5], [0.88, 2.2, 0.8, 2.9, 0.4, 3.1], [-0.1, 3.14]]],
    pane: [[-0.1, 1.05], [0.46, 1.05, 0.77, 1.14, 0.79, 1.5], [0.81, 2.1, 0.74, 2.6, 0.5, 2.74], [-0.1, 2.78]],
    side: [[1.02, 1.2], [1.15, 0.98, w - 0.5, 0.98, w - 0.2, 1.3], [w - 0.02, 1.6, w - 0.03, 2.3, w - 0.25, 2.55], [w - 0.6, 2.82, 1.2, 2.75, 1.05, 2.2]],
    lamps: [[0.42, 0.76, 0.14, 0.13], [0.62, 0.77, 0.14, 0.13]],
  }),
  // Citadis 402 : masque noir enveloppant, creusé au milieu, et casquette.
  visor: (w) => ({
    black: [[[-0.1, 0.74], [0.3, 0.74, 0.5, 1.02, 0.95, 0.96], [1.2, 0.9, 1.3, 0.62, w - 0.5, 0.72], [w - 0.05, 0.95, w + 0.05, 1.7, w - 0.05, 2.5], [w - 0.15, 3, w - 0.4, 3.3, w - 0.5, 3.6], [-0.1, 3.6]]],
    pane: [[-0.1, 1.12], [0.4, 1.12, 0.6, 1.3, 0.98, 1.24], [1.06, 1.9, 0.98, 2.4, 0.86, 2.74], [-0.1, 2.8]],
    side: [[1.24, 1.2], [w - 0.45, 1.2], [w - 0.12, 1.5, w - 0.12, 2.1, w - 0.22, 2.5], [1.12, 2.72]],
    lamps: [[0.4, 1, 0.12, 0.11], [0.6, 1.04, 0.12, 0.11], [0.8, 1.02, 0.12, 0.11]],
  }),
  // Urbos : grande bulle noire et feux en bandeau.
  bubble: (w) => ({
    black: [[[-0.1, 0.98], [0.7, 0.98, w - 1.26, 0.74, w - 0.76, 0.92], [w - 0.26, 1.12, w - 0.06, 1.75, w - 0.28, 2.35], [w - 0.46, 2.85, w - 0.71, 3.2, w - 0.96, 3.6], [-0.1, 3.6]]],
    pane: [[-0.1, 1.14], [1.02, 1.2], [1.1, 1.9, 1.02, 2.5, 0.9, 2.78], [-0.1, 2.82]],
    side: [[1.32, 1.35], [w - 0.55, 1.35], [w - 0.32, 1.65, w - 0.36, 2.2, w - 0.5, 2.55], [1.2, 2.75]],
    lamps: [[0.78, 0.99, 0.5, 0.075]],
  }),
};

export function paintFront(plan, car, { day, night, shine }) {
  const face = FRONTS[plan.front](plan.noseWrap);
  for (const shape of face.black) {
    if (day) blob(day, shape, '#0d0f12');
    if (shine) blob(shine, shape, '#9a9a9a');
  }
  if (day) {
    const glass = day.createLinearGradient(0, 1.1, 0, 3);
    glass.addColorStop(0, '#3f5962');
    glass.addColorStop(1, '#8fb2bd');
    blob(day, face.pane, glass);
    blob(day, face.side, '#0d0f12');
    day.save();
    day.translate(plan.noseWrap / 2 + 0.55, 1.85);
    day.scale(0.9, 0.93);
    day.translate(-plan.noseWrap / 2 - 0.55, -1.85);
    blob(day, face.side, '#26323a');
    day.restore();
  }
  if (shine) for (const shape of [face.pane, face.side]) blob(shine, shape, '#b0b0b0');
  if (night) blob(night, face.pane, '#141c20'); // lueur du poste de conduite
  // Feux : blancs devant, rouges derrière.
  for (const [x, y, w, h] of face.lamps) {
    if (day) {
      day.fillStyle = '#0b0c0e';
      rounded(day, x - 0.03, y - 0.03, w + 0.06, h + 0.06, h / 2 + 0.03);
    }
    for (const pen of [day, night].filter(Boolean)) {
      pen.fillStyle = car.kind === 'head' ? '#fffbe8' : '#ff2a1c';
      rounded(pen, x, y, w, h, h / 2);
    }
  }
}

export function paintOpenings(plan, car, livery, { day, night, shine }) {
  const glass = (x, y, w, h, light) => {
    if (day) {
      day.fillStyle = '#0c0e11';
      rounded(day, x, y, w, h, 0.06);
      const sheen = day.createLinearGradient(0, y, 0, y + h);
      sheen.addColorStop(0, '#2a343c');
      sheen.addColorStop(0.55, '#35444e');
      sheen.addColorStop(1, '#6d8a99');
      day.fillStyle = sheen;
      rounded(day, x + 0.06, y + 0.06, w - 0.12, h - 0.12, 0.05);
    }
    if (shine) {
      shine.fillStyle = '#fff';
      rounded(shine, x + 0.06, y + 0.06, w - 0.12, h - 0.12, 0.05);
    }
    if (night) {
      night.fillStyle = light;
      rounded(night, x + 0.08, y + 0.08, w - 0.16, h - 0.16, 0.05);
    }
  };
  for (const [from, to] of car.windows) glass(unrolled(plan, car, from), 1.12, to - from, 1.46, '#ffdfae');
  for (const [from, to, leaves] of car.doors) {
    const [x, width] = [unrolled(plan, car, from), to - from];
    if (day) {
      day.fillStyle = livery === 'black' ? '#6d737b' : '#20242a';
      rounded(day, x - 0.03, 0.34, width + 0.06, 2.28, 0.05);
    }
    for (let leaf = 0; leaf < leaves; leaf += 1) glass(x + (leaf * width) / leaves + 0.02, 0.42, width / leaves - 0.04, 2.14, '#ffe6bd');
    if (leaves === 2 && plan.front === 'bubble' && day) {
      // Joints rouges des vantaux, propres aux portes de l'Urbos.
      day.fillStyle = '#a8281f';
      for (const gap of [-0.075, 0.03]) day.fillRect(x + width / 2 + gap, 0.5, 0.045, 2);
    }
  }
}

/** Peint la caisse d'un module ; une livrée inconnue donne une teinte unie. */
export function paintLivery(pen, plan, car, livery, fallback = '#eaf4f5') {
  const paint = LIVERIES[livery] ?? plain(fallback);
  paint(pen, car.width, TOP, dice(11 + car.index * 97), car.index, car.kind !== 'middle', plan.noseWrap);
}

// ---------- Miniature de profil ----------

const PX = 24; // pixels par mètre
const FRAME = 4.75; // m ; du rail au pantographe
const LONGEST = 43.7; // la plus longue rame occupe toute la largeur, les autres sont à l'échelle
const ZOOM = 1.6; // motifs agrandis : à cette taille, les vrais seraient illisibles
const ZOOMED = ['foliage', 'gold', 'reef', 'flowers'];

/** Recul du nez à une hauteur donnée. */
function insetAt({ section }, height) {
  const next = section.findIndex(([level]) => level >= height);
  if (next <= 0) return section.at(next)[2]; // sous la jupe, ou au-dessus du toit
  const [[low, , a], [high, , b]] = [section[next - 1], section[next]];
  return a + ((b - a) * (height - low)) / (high - low);
}

/** Point de la face avant déroulée, vu de côté. */
function sideways(plan, [along, height]) {
  const { wrap, nose, round } = plan;
  if (along >= plan.noseWrap) return [along - plan.noseWrap + nose, height];
  const next = Math.max(1, wrap.findIndex((length) => length > along));
  const step = next - 1 + Math.max(0, along - wrap[next - 1]) / (wrap[next] - wrap[next - 1]);
  const inset = insetAt(plan, height);
  return [inset + (nose - inset) * (1 - Math.cos((step / TURNS) * (Math.PI / 2)) ** round), height];
}

/** Contour de `blob` découpé en petits segments, chacun projeté de côté. */
function sideBlob(pen, plan, [start, ...curves], color) {
  const points = [start];
  for (const curve of curves) {
    const from = points.at(-1);
    const [x1, y1, x2, y2] = curve.length === 6 ? curve : [...from, ...curve];
    const to = curve.slice(-2);
    for (let i = 1; i <= 8; i += 1) {
      const [t, u] = [i / 8, 1 - i / 8];
      points.push(curve.length === 2 ? [0, 1].map((k) => from[k] * u + to[k] * t)
        : [0, 1].map((k) => u ** 3 * from[k] + 3 * u * u * t * [x1, y1][k] + 3 * u * t * t * [x2, y2][k] + t ** 3 * to[k]));
    }
  }
  pen.fillStyle = color;
  pen.beginPath();
  for (const point of points) pen.lineTo(...sideways(plan, point));
  pen.fill();
}

function profileFront(pen, plan, car) {
  const face = FRONTS[plan.front](plan.noseWrap);
  for (const shape of face.black) sideBlob(pen, plan, shape, '#0d0f12');
  sideBlob(pen, plan, face.pane, '#6f93a0');
  sideBlob(pen, plan, face.side, plan.front === 'pillars' || plan.front === 'drops' ? '#2b3942' : '#33444e');
  const [x, y, , high] = face.lamps.at(-1);
  const [left] = sideways(plan, [x, y]);
  pen.fillStyle = car.kind === 'head' ? '#fff3c4' : '#ff3a2a';
  rounded(pen, left, y - 0.02, 0.24, high + 0.04, 0.06);
}

/** Contour de la caisse vue de côté. */
function silhouette(pen, plan, car) {
  const roof = plan.section.at(-1)[0];
  const bottom = plan.section[0][0];
  pen.beginPath();
  if (car.kind === 'middle') pen.rect(BELLOWS, bottom, car.length - 2 * BELLOWS, roof - bottom);
  else {
    for (const [height, , inset] of plan.section) pen.lineTo(inset, height);
    pen.lineTo(car.length - BELLOWS, roof);
    pen.lineTo(car.length - BELLOWS, bottom);
    pen.closePath();
  }
}

function profileCar(pen, plan, car, livery, color) {
  const { length, kind, index } = car;
  const roof = plan.section.at(-1)[0];
  pen.fillStyle = '#4d545c'; // soufflets, châssis et roues, lisibles sur fond clair comme sombre
  pen.fillRect(kind === 'middle' ? 0 : length - BELLOWS - 0.1, 0.4, kind === 'middle' ? length : BELLOWS + 0.1, roof - 0.55);
  pen.fillRect(kind === 'middle' ? 0.3 : 1.1, 0.2, length - (kind === 'middle' ? 0.6 : 1.4), 0.2);
  for (const x of car.wheels) {
    pen.beginPath();
    pen.arc(x, 0.31, 0.31, 0, 7);
    pen.fill();
  }
  pen.fillStyle = '#858c92'; // coffres de toit
  if (index === plan.pantograph) {
    pen.strokeStyle = '#6a7177';
    pen.lineWidth = 0.09;
    pen.beginPath();
    pen.moveTo(length / 2 + 0.8, roof);
    pen.lineTo(length / 2 - 0.7, roof + 0.55);
    pen.lineTo(length / 2 + 0.4, roof + 1.08);
    pen.moveTo(length / 2 - 0.2, roof + 1.1);
    pen.lineTo(length / 2 + 1, roof + 1.1);
    pen.stroke();
  } else pen.fillRect(kind === 'middle' ? 0.9 : plan.nose + 1.2, roof - 0.1, kind === 'middle' ? length - 1.8 : 2.8, 0.24);

  pen.save();
  silhouette(pen, plan, car);
  pen.clip();
  pen.save();
  const zoom = ZOOMED.includes(livery) ? ZOOM : 1;
  pen.scale(zoom, zoom);
  paintLivery(pen, plan, car, livery, color);
  pen.restore();
  // Les ouvertures sont décrites sur le flanc déroulé : on les ramène à leur place vue de côté.
  pen.save();
  if (kind !== 'middle') pen.translate(plan.nose - plan.noseWrap, 0);
  paintOpenings(plan, car, livery, { day: pen });
  pen.restore();
  if (kind !== 'middle') profileFront(pen, plan, car);
  pen.restore();
  silhouette(pen, plan, car);
  pen.strokeStyle = 'rgba(130, 138, 146, .75)'; // la rame se détache sur fond clair comme sombre
  pen.lineWidth = 0.06;
  pen.stroke();
}

const pictures = new Map();

/** Miniature de la rame dans sa livrée, ou null si ce modèle n'a pas de dessin. */
export function tramDrawing(model, line, livery) {
  if (knowsBus(model)) return busDrawing(model);
  if (!knows(model)) return null;
  const plan = planOf(model);
  const key = `${model}|${livery ?? line.color}`;
  const blank = (scale) => Object.assign(document.createElement('canvas'), {
    width: Math.ceil(plan.total * scale), height: Math.ceil(FRAME * scale),
  });
  if (!pictures.has(key)) {
    const canvas = blank(PX);
    const pen = canvas.getContext('2d');
    for (const car of plan.cars) {
      const flipped = car.kind === 'tail';
      pen.setTransform(flipped ? -PX : PX, 0, 0, -PX, (car.start + (flipped ? car.length : 0)) * PX, (FRAME - 0.03) * PX);
      profileCar(pen, plan, car, livery, line.color);
    }
    pictures.set(key, canvas);
  }
  // Une copie par affichage : un même élément ne peut pas être à deux endroits de la page.
  // Elle est réduite avec soin, plutôt que par le navigateur qui ferait grésiller les motifs.
  const canvas = blank(devicePixelRatio > 1.3 ? PX : PX / 2);
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(pictures.get(key), 0, 0, canvas.width, canvas.height);
  canvas.className = 'drawing';
  canvas.style.width = `${(100 * plan.total) / LONGEST}%`;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `Dessin d’une rame ${model}`);
  return canvas;
}
