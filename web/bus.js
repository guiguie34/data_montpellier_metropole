// MAN Lion's City 12 E du Bustram de Montpellier : mesures, livrée originale à rubans, faces et miniature.
// Utilisé par drawings.js (miniature de profil) et par la maquette 3D (textures des faces et du toit).
// Livrée originale dans l'esprit du Bustram (rubans bleus et rouges courbes par paquets qui se croisent,
// vitrage noir continu, lignes de petits mots suggérés) : aucun logo ni décalque de l'œuvre réelle.

// Mesures officielles MAN (longueur, largeur, hauteur, essieux) ; positions des portes, baies,
// hauteurs de ceinture et de bandeau estimées d'après photos en corrigeant la perspective.
export const BUS = {
  name: "Lion's City 12 E",
  length: 12.2, // m (fiche MAN)
  width: 2.55, // m (fiche MAN)
  height: 3.32, // m (fiche MAN, pavillon noir inclus)
  floor: 0.3, // m (plancher bas)
  axles: [2.775, 8.78], // m depuis l'avant (porte-à-faux 2,775 m + empattement 6,005 m)
  wheel: 0.48, // m (rayon roue, estimé sur pneus 275/70 R22.5)
  // Trois portes doubles à droite uniquement (estimées d'après photos) :
  // avant devant l'essieu avant, milieu entre les essieux, arrière derrière l'essieu arrière.
  doors: [[0.55, 1.85], [5.65, 6.95], [9.95, 11.25]],
  // Baies vitrées côté portes entre les portes (estimées d'après photos) ;
  // côté gauche, le vitrage est continu sans aucune porte.
  windows: [[1.98, 3.05], [3.22, 5.52], [7.08, 9.82], [11.38, 11.92]],
  glass: [1.26, 2.56], // m : bas et haut du vitrage (estimés d'après photos)
  roof: 3.12, // m : haut du bandeau blanc à rubans, avant l'arrondi du pavillon noir (estimé)
};

export const knowsBus = (name) => name === BUS.name;

// ---------- Couleurs et constantes géométriques ----------

const WHITE = '#f4f6f9';
const BLUE = '#1f6fd0';
const RED = '#e0322f';
const BLACK = '#111419';
const ROOF_DARK = '#161a20';

const HALF_W = BUS.width / 2;
const PERIM = 2 * (BUS.length + BUS.width); // 29,5 m : périmètre continu autour de la caisse
const SKIRT_TOP = 0.9; // m : séparation entre bas de caisse blanc et bandeau noir des mots (estimée)
const PILLAR_X = 0.38; // m : largeur du montant blanc avant retombant au coin (estimée)
const REAR_PILLAR = 0.24; // m : montant arrière avant le coin (estimé)
const ARCH_R = 0.56; // m : rayon de découpe du passage de roue (estimé)
// Montant noir oblique caractéristique derrière l'essieu avant : [xBas, xHaut, largeur] (estimés)
const OBLIQUE = [2.46, 3.38, 0.16];

// Constantes partagées avec la miniature de drawings.js (même échelle : 12,2 / 43,7).
const LONGEST = 43.7;
const MINI_PX = 48; // définition de rendu du maître, réduite ensuite proprement
const MINI_FRAME = 3.56; // m : hauteur de la miniature (caisse 3,32 m + marge)

const WORD_PALETTE = [
  '#35bedc', '#ee7a2f', '#e54242', '#e4eaf0', '#42be76',
  '#e26aa8', '#52a6e6', '#a87ee6', '#ebb846', '#6ec882',
];

function dice(seed) {
  let state = seed;
  return () => {
    state = (state * 16_807) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

function rounded(pen, x, y, w, h, r) {
  pen.beginPath();
  pen.roundRect(x, y, w, h, r);
  pen.fill();
}

function quad(pen, points, color) {
  pen.fillStyle = color;
  pen.beginPath();
  pen.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) pen.lineTo(points[i][0], points[i][1]);
  pen.closePath();
  pen.fill();
}

// ---------- Livrée continue à rubans courbes ----------
// Repère déroulé s autour du périmètre [-PERIM/2, +PERIM/2] :
// - Avant (paintNose) : u = s ∈ [-HALF_W, +HALF_W] (u < 0 = coin droit/portes, u > 0 = coin gauche)
// - Flanc gauche : s = +HALF_W + x ∈ [+HALF_W, +HALF_W + length]
// - Flanc droit  : s = -HALF_W - x ∈ [-HALF_W - length, -HALF_W]
// - Arrière (paintTail) : u = -HALF_W joint s = +HALF_W + length, u = +HALF_W joint s = -HALF_W - length.

function sampleCubic(p0, p1, p2, p3, steps = 26) {
  const pts = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    const x = u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0];
    const y = u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1];
    pts.push([x, y]);
  }
  return pts;
}

/** Trace un paquet de rubans bleus et rouges parallèles le long d'une courbe cubique. */
function strokeBundle(pen, p0, p1, p2, p3, { count = 4, width = 0.082, pitch = 0.168, phase = 0, backing = true } = {}) {
  const pts = sampleCubic(p0, p1, p2, p3);
  const normals = pts.map((_, i) => {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const dx = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    return [-dy / len, dx / len];
  });
  pen.lineCap = 'butt';
  pen.lineJoin = 'round';
  if (backing) {
    pen.strokeStyle = WHITE;
    pen.lineWidth = (count - 1) * pitch + width + 0.055;
    pen.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? pen.moveTo(x, y) : pen.lineTo(x, y)));
    pen.stroke();
  }
  for (let k = 0; k < count; k += 1) {
    const offset = (k - (count - 1) / 2) * pitch;
    pen.strokeStyle = (k + phase) % 2 === 0 ? BLUE : RED;
    pen.lineWidth = width;
    pen.beginPath();
    pts.forEach(([x, y], i) => {
      const px = x + normals[i][0] * offset;
      const py = y + normals[i][1] * offset;
      if (i === 0) pen.moveTo(px, py);
      else pen.lineTo(px, py);
    });
    pen.stroke();
  }
}

/** Paquets de rubans déterministes dans l'espace périmétrique (s, y). */
const BUNDLES = (() => {
  const list = [];
  const add = (p0, p1, p2, p3, opts) => list.push({ p0, p1, p2, p3, opts });
  const addMirrored = (p0, p1, p2, p3, opts) => {
    add(p0, p1, p2, p3, opts);
    add([-p0[0], p0[1]], [-p1[0], p1[1]], [-p2[0], p2[1]], [-p3[0], p3[1]], opts);
  };

  // --- 1. Bandeau haut (y ∈ [2,45..3,25]) : paquets courbes qui ondulent et se croisent ---
  // Couche de fond : grandes arches souples le long des deux flancs et vers l'arrière.
  const rTop = dice(421);
  for (let i = 0; i < 11; i += 1) {
    const s0 = -15.6 + i * 2.85 + (rTop() - 0.5) * 0.45;
    const span = 2.6 + rTop() * 1.1;
    const up = i % 2 === 0;
    const yA = up ? 2.42 : 3.22;
    const yB = up ? 3.22 : 2.42;
    const bend = (rTop() - 0.5) * 0.35;
    add(
      [s0, yA],
      [s0 + span * 0.35, up ? 2.68 + bend : 2.98 + bend],
      [s0 + span * 0.68, up ? 3.04 - bend : 2.62 - bend],
      [s0 + span, yB],
      { count: 4 + (i % 2), width: 0.08, pitch: 0.165, phase: i % 2, backing: false },
    );
  }
  // Couche croisée par-dessus : vagues en S qui passent sur la couche précédente (fond blanc).
  for (let i = 0; i < 9; i += 1) {
    const s0 = -14.2 + i * 3.25 + (rTop() - 0.5) * 0.35;
    const span = 2.9 + rTop() * 0.9;
    const dip = i % 2 === 0;
    add(
      [s0, dip ? 3.24 : 2.46],
      [s0 + span * 0.3, dip ? 2.48 : 3.16],
      [s0 + span * 0.72, dip ? 2.54 : 3.18],
      [s0 + span, dip ? 3.22 : 2.44],
      { count: 4, width: 0.082, pitch: 0.17, phase: (i + 1) % 2, backing: true },
    );
  }

  // --- 2. Cascades aux coins avant (s ≈ ±HALF_W = ±1,275), continues du haut au bouclier ---
  // Retombée du bandeau haut sur le montant vertical avant jusqu'à la ceinture.
  addMirrored(
    [2.75, 3.25], [1.95, 3.02], [1.48, 2.75], [0.95, 2.25],
    { count: 5, width: 0.085, pitch: 0.172, phase: 0, backing: true },
  );
  addMirrored(
    [1.82, 2.38], [1.5, 2.02], [1.18, 1.72], [0.78, 1.38],
    { count: 4, width: 0.082, pitch: 0.17, phase: 1, backing: true },
  );
  // Retombée basse : du montant avant vers les coins du bouclier (au-dessus des phares).
  addMirrored(
    [1.72, 1.56], [1.34, 1.2], [0.96, 0.96], [0.46, 0.74],
    { count: 4, width: 0.082, pitch: 0.17, phase: 0, backing: true },
  );
  addMirrored(
    [2.35, 0.96], [1.72, 0.72], [1.22, 0.52], [0.68, 0.24],
    { count: 4, width: 0.084, pitch: 0.172, phase: 1, backing: true },
  );

  // --- 3. Bas de caisse (y ∈ [0,25..0,96]) : rubans courbes croisés sur les flancs et l'arrière ---
  const rLow = dice(887);
  for (let i = 0; i < 12; i += 1) {
    const s0 = -15.4 + i * 2.65 + (rLow() - 0.5) * 0.4;
    if (Math.abs(s0 + 1.2) < 1.1) continue; // laisse la place aux cascades de coin avant
    const span = 2.3 + rLow() * 0.95;
    const up = i % 2 === 0;
    add(
      [s0, up ? 0.24 : 0.96],
      [s0 + span * 0.35, up ? 0.52 : 0.74],
      [s0 + span * 0.68, up ? 0.82 : 0.42],
      [s0 + span, up ? 0.98 : 0.24],
      { count: 4, width: 0.082, pitch: 0.17, phase: i % 2, backing: false },
    );
  }
  // Vagues croisées en bas de caisse (arches dynamiques entre roues et portes).
  for (let i = 0; i < 9; i += 1) {
    const s0 = -14.6 + i * 3.35 + (rLow() - 0.5) * 0.35;
    if (Math.abs(s0 + 1.4) < 1.3) continue;
    const span = 2.6 + rLow() * 0.85;
    const arch = i % 2 === 0;
    add(
      [s0, arch ? 0.24 : 0.96],
      [s0 + span * 0.32, arch ? 0.95 : 0.28],
      [s0 + span * 0.68, arch ? 0.92 : 0.3],
      [s0 + span, arch ? 0.26 : 0.96],
      { count: 4, width: 0.08, pitch: 0.168, phase: (i + 1) % 2, backing: true },
    );
  }
  return list;
})();

/** Peint le champ continu de rubans dans le repère de la face voulue. */
function paintRibbonField(pen, mode) {
  pen.save();
  if (mode === 'left') {
    pen.translate(-HALF_W, 0);
    for (const b of BUNDLES) strokeBundle(pen, b.p0, b.p1, b.p2, b.p3, b.opts);
  } else if (mode === 'right') {
    pen.scale(-1, 1);
    pen.translate(HALF_W, 0);
    for (const b of BUNDLES) strokeBundle(pen, b.p0, b.p1, b.p2, b.p3, b.opts);
  } else if (mode === 'nose') {
    for (const b of BUNDLES) strokeBundle(pen, b.p0, b.p1, b.p2, b.p3, b.opts);
  } else if (mode === 'tail') {
    // Recouvre le raccord s = ±PERIM/2 au milieu de la face arrière.
    for (const shift of [-PERIM / 2, PERIM / 2]) {
      pen.save();
      pen.translate(shift, 0);
      for (const b of BUNDLES) strokeBundle(pen, b.p0, b.p1, b.p2, b.p3, b.opts);
      pen.restore();
    }
  }
  pen.restore();
}

// ---------- Petits mots colorés suggérés sous les vitres ----------

/** Trois lignes de bribes typographiques colorées (illisibles à cette échelle) sur fond noir. */
function paintWordBand(pen, xFrom, xTo, yBase, seed) {
  const random = dice(seed);
  const rows = [
    { y: yBase + 0.055, h: 0.095, pitch: 0.052, stroke: 0.017, gap: 0.085 },
    { y: yBase + 0.175, h: 0.068, pitch: 0.038, stroke: 0.013, gap: 0.068 },
    { y: yBase + 0.268, h: 0.05, pitch: 0.03, stroke: 0.011, gap: 0.055 },
  ];
  pen.save();
  pen.lineCap = 'square';
  pen.lineJoin = 'round';
  for (const row of rows) {
    let x = xFrom + 0.06;
    while (x < xTo - 0.14) {
      const letters = 4 + Math.floor(random() * 6);
      const color = WORD_PALETTE[Math.floor(random() * WORD_PALETTE.length)];
      pen.strokeStyle = color;
      pen.fillStyle = color;
      pen.lineWidth = row.stroke;
      for (let l = 0; l < letters && x < xTo - 0.08; l += 1) {
        const shape = Math.floor(random() * 5);
        const w = row.pitch * 0.62;
        const y0 = row.y;
        const y1 = row.y + row.h;
        pen.beginPath();
        if (shape === 0) {
          pen.moveTo(x, y0);
          pen.lineTo(x, y1);
          pen.moveTo(x, y1);
          pen.lineTo(x + w, y1);
        } else if (shape === 1) {
          pen.moveTo(x, y0);
          pen.lineTo(x + w * 0.45, y1);
          pen.lineTo(x + w, y0);
        } else if (shape === 2) {
          pen.rect(x, y0 + row.h * 0.1, w, row.h * 0.8);
        } else if (shape === 3) {
          pen.moveTo(x, y0);
          pen.lineTo(x, y1);
          pen.moveTo(x, y0 + row.h * 0.5);
          pen.lineTo(x + w * 0.85, y0 + row.h * 0.5);
          pen.moveTo(x, y0);
          pen.lineTo(x + w, y0);
        } else {
          pen.moveTo(x, y0);
          pen.lineTo(x, y1);
          pen.moveTo(x + w, y0);
          pen.lineTo(x + w, y1);
          pen.moveTo(x, y1 * 0.5 + y0 * 0.5);
          pen.lineTo(x + w, y1 * 0.5 + y0 * 0.5);
        }
        pen.stroke();
        x += row.pitch;
      }
      x += row.gap + random() * 0.04;
    }
  }
  pen.restore();
}

// ---------- Roues, vitrages, portes et feux ----------

function paintWheel(pen, axle, { day, shine }) {
  const cy = BUS.wheel;
  if (day) {
    // Passage de roue sombre découpé dans le bas de caisse.
    day.fillStyle = '#0e1014';
    day.beginPath();
    day.arc(axle, cy, ARCH_R, 0, Math.PI * 2);
    day.fill();
    // Pneu sombre.
    day.fillStyle = '#24282e';
    day.beginPath();
    day.arc(axle, cy, BUS.wheel, 0, Math.PI * 2);
    day.fill();
    // Flanc de pneu subtil.
    day.strokeStyle = '#343a42';
    day.lineWidth = 0.03;
    day.beginPath();
    day.arc(axle, cy, BUS.wheel - 0.08, 0, Math.PI * 2);
    day.stroke();
    // Enjoliveur gris clair ajouré (style MAN électrique, sans logo).
    day.fillStyle = '#d3d9e0';
    day.beginPath();
    day.arc(axle, cy, 0.29, 0, Math.PI * 2);
    day.fill();
    day.fillStyle = '#22262c';
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      day.beginPath();
      day.ellipse(axle + Math.cos(a) * 0.21, cy + Math.sin(a) * 0.21, 0.055, 0.032, a, 0, Math.PI * 2);
      day.fill();
    }
    // Moyeu central sombre cerclé d'un fin filet bleu électrique.
    day.fillStyle = '#181c22';
    day.beginPath();
    day.arc(axle, cy, 0.12, 0, Math.PI * 2);
    day.fill();
    day.strokeStyle = BLUE;
    day.lineWidth = 0.022;
    day.beginPath();
    day.arc(axle, cy, 0.1, 0, Math.PI * 2);
    day.stroke();
  }
  if (shine) {
    // Pneu mat dans le passage de roue, léger reflet sur l'enjoliveur.
    shine.fillStyle = '#000';
    shine.beginPath();
    shine.arc(axle, cy, ARCH_R, 0, Math.PI * 2);
    shine.fill();
    shine.fillStyle = '#5a5a5a';
    shine.beginPath();
    shine.arc(axle, cy, 0.28, 0, Math.PI * 2);
    shine.fill();
  }
}

function paintGlassPane(x, y, w, h, { day, night, shine }, nightColor = '#ffdfab') {
  if (day) {
    const sheen = day.createLinearGradient(0, y, 0, y + h);
    sheen.addColorStop(0, '#1c242b');
    sheen.addColorStop(0.45, '#25313a');
    sheen.addColorStop(0.82, '#3d515e');
    sheen.addColorStop(1, '#587180');
    day.fillStyle = sheen;
    rounded(day, x, y, w, h, 0.03);
    // Reflet intérieur doux des rampes lumineuses au plafond du bus.
    day.fillStyle = 'rgba(235, 224, 195, 0.14)';
    day.fillRect(x + 0.06, y + h - 0.16, Math.max(0, w - 0.12), 0.05);
  }
  if (shine) {
    shine.fillStyle = '#ffffff';
    rounded(shine, x, y, w, h, 0.03);
  }
  if (night) {
    const glow = night.createLinearGradient(0, y, 0, y + h);
    glow.addColorStop(0, '#d8a665');
    glow.addColorStop(0.55, nightColor);
    glow.addColorStop(1, '#fff1cf');
    night.fillStyle = glow;
    rounded(night, x + 0.03, y + 0.03, Math.max(0, w - 0.06), Math.max(0, h - 0.06), 0.03);
  }
}

function paintDoor(from, to, { day, night, shine }) {
  const width = to - from;
  const yBottom = BUS.floor + 0.03;
  const yTop = BUS.glass[1] - 0.06;
  if (day) {
    day.fillStyle = '#161a20';
    rounded(day, from - 0.03, yBottom, width + 0.06, yTop - yBottom + 0.05, 0.04);
  }
  if (shine) {
    shine.fillStyle = '#404040';
    rounded(shine, from - 0.03, yBottom, width + 0.06, yTop - yBottom + 0.05, 0.04);
  }
  for (let leaf = 0; leaf < 2; leaf += 1) {
    const lx = from + (leaf * width) / 2 + 0.035;
    const lw = width / 2 - 0.07;
    // Vitre haute et basse continue sur chaque vantail.
    paintGlassPane(lx, yBottom + 0.12, lw, yTop - yBottom - 0.18, { day, night, shine }, '#ffe6b8');
    if (day) {
      // Barre de maintien intérieure suggérée et cadre fin de vantail.
      day.strokeStyle = 'rgba(210, 218, 224, 0.25)';
      day.lineWidth = 0.025;
      day.beginPath();
      day.moveTo(lx + 0.06, 1.05);
      day.lineTo(lx + lw - 0.06, 1.05);
      day.stroke();
    }
  }
  if (day) {
    // Joint central vertical entre les deux vantaux.
    day.fillStyle = '#0c0e11';
    day.fillRect(from + width / 2 - 0.022, yBottom + 0.04, 0.044, yTop - yBottom - 0.04);
  }
}

/** Matrice de diodes blanches pour la girouette (ligne A / Bustram, sans logo). */
function paintLedStrip(pen, x, y, w, h, color, seed, density = 0.62) {
  const random = dice(seed);
  const cols = Math.max(8, Math.round(w / 0.042));
  const rows = Math.max(4, Math.round(h / 0.042));
  const dx = w / cols;
  const dy = h / rows;
  pen.fillStyle = color;
  // Lettre "A" stylisée en diodes à gauche (si bande large) puis motif de destination.
  const aCols = cols >= 18 ? 6 : cols;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < aCols; c += 1) {
      const u = c / Math.max(1, aCols - 1);
      const v = r / Math.max(1, rows - 1);
      const leftLeg = Math.abs(u - 0.5 * v) < 0.19;
      const rightLeg = Math.abs(u - (1 - 0.5 * v)) < 0.19;
      const bar = Math.abs(v - 0.36) < 0.16 && u > 0.2 && u < 0.8;
      if (leftLeg || rightLeg || bar) {
        pen.fillRect(x + c * dx + dx * 0.2, y + r * dy + dy * 0.2, dx * 0.62, dy * 0.62);
      }
    }
  }
  if (cols >= 18) {
    for (let c = aCols + 2; c < cols - 1; c += 1) {
      const wordBreak = (c - aCols) % 7 === 0;
      if (wordBreak) continue;
      for (let r = 1; r < rows - 1; r += 1) {
        if (random() < density) {
          pen.fillRect(x + c * dx + dx * 0.22, y + r * dy + dy * 0.22, dx * 0.56, dy * 0.56);
        }
      }
    }
  }
}

// ---------- API publique : faces et toit ----------

/** Retourne un motif sur sa propre largeur, pour qu'il se lise à l'endroit sur un flanc plaqué en miroir. */
function flipped(pen, from, to, draw) {
  pen.save();
  pen.translate(from + to, 0);
  pen.scale(-1, 1);
  draw();
  pen.restore();
}

/**
 * Peint un flanc : side = 'right' (trois portes) | 'left' (sans porte). Zone [0..length] × [0..height].
 * `mirrored` : le flanc sera vu avec l'avant à droite (côté droit en 3D) ; ses écritures sont retournées.
 */
export function paintSide(side, pens = {}) {
  const { day, night, shine, mirrored = false } = pens ?? {};
  const written = (pen, from, to, draw) => (mirrored ? flipped(pen, from, to, draw) : draw());
  const isRight = side === 'right';
  const [gLow, gHigh] = BUS.glass;
  const xGlassStart = PILLAR_X + 0.04;
  const xGlassEnd = BUS.length - REAR_PILLAR;

  if (day) {
    day.save();
    day.beginPath();
    day.rect(0, BUS.floor, BUS.length, BUS.height - BUS.floor);
    day.clip();

    // 1. Fond blanc de carrosserie + rubans continus sur le bandeau haut, le bas de caisse et le montant avant.
    day.fillStyle = WHITE;
    day.fillRect(0, BUS.floor, BUS.length, BUS.height - BUS.floor);
    paintRibbonField(day, isRight ? 'right' : 'left');

    // 2. Pavillon noir arrondi au-dessus du bandeau haut (y ∈ [roof..height]).
    day.fillStyle = ROOF_DARK;
    day.fillRect(0, BUS.roof, BUS.length, BUS.height - BUS.roof);
    // Légère courbure noire à l'extrême pointe avant du toit.
    quad(day, [[0, BUS.roof - 0.14], [0.55, BUS.roof], [0, BUS.height]], ROOF_DARK);
    // Fin filet de jointure entre le pavillon noir et le bandeau blanc.
    day.fillStyle = '#0a0c10';
    day.fillRect(0, BUS.roof - 0.025, BUS.length, 0.03);

    // 3. Zone vitrée et bandeau noir continu sous les vitres (y ∈ [SKIRT_TOP..gHigh]).
    day.fillStyle = BLACK;
    day.fillRect(xGlassStart, SKIRT_TOP, xGlassEnd - xGlassStart, gHigh - SKIRT_TOP);

    // 4. Lignes de petits mots colorés suggérés sous les vitres.
    written(day, xGlassStart, xGlassEnd, () => paintWordBand(day, xGlassStart, xGlassEnd, SKIRT_TOP, isRight ? 313 : 577));

    // 5. Légère remontée noire devant l'essieu avant côté conducteur (comme sur la photo).
    if (!isRight) {
      quad(day, [
        [0, 0.62], [PILLAR_X, 0.68], [PILLAR_X, SKIRT_TOP + 0.02], [0, SKIRT_TOP - 0.04],
      ], BLACK);
    }

    day.restore();
  }

  if (shine) {
    shine.save();
    shine.beginPath();
    shine.rect(0, BUS.floor, BUS.length, BUS.height - BUS.floor);
    shine.clip();
    // Carrosserie blanche vernie, pavillon satiné, bandeau noir brillant.
    shine.fillStyle = '#383838';
    shine.fillRect(0, BUS.floor, BUS.length, BUS.roof - BUS.floor);
    shine.fillStyle = '#686868';
    shine.fillRect(0, BUS.roof, BUS.length, BUS.height - BUS.roof);
    shine.fillStyle = '#929292';
    shine.fillRect(xGlassStart, SKIRT_TOP, xGlassEnd - xGlassStart, gHigh - SKIRT_TOP);
    shine.restore();
  }

  // 6. Baies vitrées continues.
  if (isRight) {
    // Côté droit : baies entre les trois portes, puis les portes doubles elles-mêmes.
    for (const [from, to] of BUS.windows) {
      paintGlassPane(from, gLow, to - from, gHigh - gLow - 0.05, { day, night, shine });
    }
    // Fin montant vertical intermédiaire dans les grandes baies pour suggérer les joints de vitre.
    if (day) {
      day.fillStyle = '#0b0d10';
      for (const x of [4.45, 8.45]) day.fillRect(x - 0.025, gLow, 0.05, gHigh - gLow);
    }
    for (const [from, to] of BUS.doors) {
      paintDoor(from, to, { day, night, shine });
    }
  } else {
    // Côté gauche : vitrage continu sans aucune porte, divisé en baies régulières.
    const leftBays = [[0.48, 2.38], [2.58, 4.45], [4.52, 6.38], [6.45, 8.32], [8.39, 10.2], [10.27, 11.9]];
    for (const [from, to] of leftBays) {
      // Fenêtre conducteur légèrement plus basse devant le montant oblique.
      const low = from < 2 ? gLow - 0.04 : gLow;
      paintGlassPane(from, low, to - from, gHigh - low - 0.05, { day, night, shine });
    }
    if (day) {
      // Montant fin du châssis coulissant conducteur.
      day.fillStyle = '#0c0e11';
      day.fillRect(1.36, gLow - 0.04, 0.045, gHigh - gLow + 0.04);
    }
  }

  // 7. Montant noir oblique caractéristique derrière l'essieu avant (sur les deux flancs).
  const [obLow, obHigh, obW] = OBLIQUE;
  const obliquePoly = [
    [obLow - obW / 2, gLow - 0.04],
    [obLow + obW / 2, gLow - 0.04],
    [obHigh + obW / 2, gHigh + 0.02],
    [obHigh - obW / 2, gHigh + 0.02],
  ];
  if (day) {
    quad(day, obliquePoly, '#0f1217');
    // Léger reflet d'arête grise sur le montant oblique.
    day.strokeStyle = 'rgba(180, 192, 204, 0.35)';
    day.lineWidth = 0.02;
    day.beginPath();
    day.moveTo(obLow - obW / 2, gLow);
    day.lineTo(obHigh - obW / 2, gHigh);
    day.stroke();
  }
  if (night) quad(night, obliquePoly, '#000000');
  if (shine) quad(shine, obliquePoly, '#909090');

  // 8. Girouette latérale à diodes blanches au-dessus de la première baie (côté portes).
  if (isRight) {
    if (day) {
      day.fillStyle = '#080a0d';
      day.fillRect(2.04, gHigh - 0.28, 0.88, 0.2);
      written(day, 2.08, 2.88, () => paintLedStrip(day, 2.08, gHigh - 0.25, 0.8, 0.14, '#e8eef5', 701, 0.55));
    }
    if (night) {
      night.fillStyle = '#000';
      night.fillRect(2.04, gHigh - 0.28, 0.88, 0.2);
      written(night, 2.08, 2.88, () => paintLedStrip(night, 2.08, gHigh - 0.25, 0.8, 0.14, '#ffffff', 701, 0.55));
    }
  }

  // 9. Feux de gabarit latéraux ambre sur le bas de caisse.
  const markers = isRight ? [2.02, 3.62, 5.25, 7.42, 9.6] : [1.95, 3.85, 6.2, 8.05, 10.6];
  for (const mx of markers) {
    if (day) {
      day.fillStyle = '#f08a18';
      rounded(day, mx - 0.05, 0.44, 0.1, 0.045, 0.015);
    }
    if (night) {
      night.fillStyle = '#ff9c24';
      rounded(night, mx - 0.05, 0.44, 0.1, 0.045, 0.015);
    }
  }

  // 10. Rétroviseur / bras caméra au coin supérieur avant.
  if (day) {
    day.fillStyle = WHITE;
    rounded(day, 0.22, gHigh + 0.04, 0.3, 0.13, 0.05);
    day.fillStyle = '#181c22';
    rounded(day, 0.26, gHigh + 0.06, 0.18, 0.07, 0.03);
  }

  // 11. Passages de roue et roues aux deux essieux officiels.
  for (const axle of BUS.axles) {
    paintWheel(day, axle, { day, shine });
    if (night) {
      night.fillStyle = '#000';
      night.beginPath();
      night.arc(axle, BUS.wheel, ARCH_R, 0, Math.PI * 2);
      night.fill();
    }
  }
}

/** Peint la face avant vue de face. Zone [-width/2..width/2] × [0..height]. */
export function paintNose(pens = {}) {
  const { day, night, shine } = pens ?? {};

  if (day) {
    day.save();
    day.beginPath();
    day.rect(-HALF_W, BUS.floor, BUS.width, BUS.height - BUS.floor);
    day.clip();

    // 1. Fond blanc du bouclier et des montants + rubans continus sur les coins.
    day.fillStyle = WHITE;
    day.fillRect(-HALF_W, BUS.floor, BUS.width, BUS.height - BUS.floor);
    paintRibbonField(day, 'nose');

    // 2. Pavillon noir bombé en haut.
    day.fillStyle = ROOF_DARK;
    day.fillRect(-HALF_W, BUS.roof - 0.02, BUS.width, BUS.height - BUS.roof + 0.04);

    // 3. Grand pare-brise noir enveloppant (encadré par les fins montants blancs à rubans).
    const wsW = BUS.width - 0.26;
    day.fillStyle = '#0d1014';
    rounded(day, -wsW / 2, 0.94, wsW, 2.24, 0.1);
    // Retombée centrale en léger V du masque noir au-dessus du bouclier.
    quad(day, [[-0.95, 1.02], [0.95, 1.02], [0.68, 0.9], [-0.68, 0.9]], '#0d1014');

    // 4. Vitre du pare-brise avec dégradé ciel-cabine.
    const glass = day.createLinearGradient(0, 1.24, 0, 2.66);
    glass.addColorStop(0, '#2a3942');
    glass.addColorStop(0.5, '#3f5763');
    glass.addColorStop(1, '#7ea0ae');
    day.fillStyle = glass;
    rounded(day, -wsW / 2 + 0.07, 1.24, wsW - 0.14, 1.4, 0.06);

    // Essuie-glaces discrets au bas du pare-brise.
    day.strokeStyle = '#12151a';
    day.lineWidth = 0.028;
    day.beginPath();
    day.moveTo(-0.55, 1.28);
    day.lineTo(0.28, 1.36);
    day.moveTo(0.52, 1.26);
    day.lineTo(-0.08, 1.32);
    day.stroke();

    // 5. Girouette à diodes blanches en haut du pare-brise.
    day.fillStyle = '#08090c';
    rounded(day, -0.98, 2.68, 1.96, 0.34, 0.04);
    paintLedStrip(day, -0.9, 2.74, 1.8, 0.22, '#f2f7ff', 109, 0.62);

    // 6. Bandeau blanc sous le pare-brise et fine baguette chrome centrale.
    quad(day, [[-1.12, 0.88], [1.12, 0.88], [0.85, 0.78], [-0.85, 0.78]], WHITE);
    day.fillStyle = '#cfd6de';
    rounded(day, -0.78, 0.84, 1.56, 0.045, 0.02);

    // 7. Calandre noire trapézoïdale (sans logo MAN).
    quad(day, [[-0.86, 0.79], [0.86, 0.79], [0.7, 0.46], [-0.7, 0.46]], '#101318');
    // Fines lamelles horizontales de calandre.
    day.strokeStyle = '#252a32';
    day.lineWidth = 0.015;
    for (const gy of [0.56, 0.64, 0.72]) {
      day.beginPath();
      day.moveTo(-0.62, gy);
      day.lineTo(0.62, gy);
      day.stroke();
    }

    // 8. Blocs optiques dans des niches noires + filet bleu électrique caractéristique autour des phares.
    for (const s of [-1, 1]) {
      quad(day, [
        [s * 0.72, 0.46], [s * 1.18, 0.5], [s * 1.22, 0.76], [s * 0.84, 0.79],
      ], '#0d1015');
      // Filet bleu vif qui souligne le phare côté calandre et au-dessus.
      day.strokeStyle = BLUE;
      day.lineWidth = 0.036;
      day.lineCap = 'round';
      day.beginPath();
      day.moveTo(s * 0.73, 0.48);
      day.lineTo(s * 0.84, 0.75);
      day.lineTo(s * 1.2, 0.73);
      day.stroke();
      // Optique LED.
      day.fillStyle = '#f8f9fc';
      rounded(day, s > 0 ? 0.86 : -1.14, 0.54, 0.28, 0.13, 0.035);
      day.fillStyle = '#cfd8e3';
      day.fillRect(s > 0 ? 0.9 : -1.1, 0.56, 0.09, 0.09);
      day.fillRect(s > 0 ? 1.02 : -0.98, 0.56, 0.09, 0.09);
    }

    // 9. Lèvre inférieure blanche du bouclier, plaque et écopes basses.
    day.fillStyle = WHITE;
    day.fillRect(-0.74, BUS.floor, 1.48, 0.16);
    day.fillStyle = '#e2e6ec';
    rounded(day, -0.25, 0.35, 0.5, 0.1, 0.015);
    day.strokeStyle = '#9aa3ae';
    day.lineWidth = 0.014;
    day.strokeRect(-0.25, 0.35, 0.5, 0.1);
    day.fillStyle = '#181c22';
    for (const s of [-1, 1]) {
      rounded(day, s > 0 ? 0.82 : -1.1, 0.34, 0.28, 0.075, 0.025);
    }

    day.restore();
  }

  if (night) {
    // Girouette blanche lumineuse.
    paintLedStrip(night, -0.9, 2.74, 1.8, 0.22, '#ffffff', 109, 0.62);
    // Douce lueur de cabine derrière le pare-brise.
    const cab = night.createLinearGradient(0, 1.24, 0, 2.62);
    cab.addColorStop(0, '#1e252a');
    cab.addColorStop(1, '#3d3629');
    night.fillStyle = cab;
    rounded(night, -1.06, 1.26, 2.12, 1.36, 0.06);
    // Phares avant blancs brillants + feux de position hauts.
    night.fillStyle = '#fff9e2';
    for (const s of [-1, 1]) {
      rounded(night, s > 0 ? 0.86 : -1.14, 0.54, 0.28, 0.13, 0.035);
      rounded(night, s > 0 ? 0.96 : -1.08, 3.06, 0.12, 0.05, 0.02);
    }
  }

  if (shine) {
    shine.fillStyle = '#383838';
    shine.fillRect(-HALF_W, BUS.floor, BUS.width, BUS.height - BUS.floor);
    shine.fillStyle = '#c4c4c4';
    rounded(shine, -(BUS.width - 0.26) / 2, 0.94, BUS.width - 0.26, 2.24, 0.1);
    shine.fillStyle = '#ffffff';
    rounded(shine, -(BUS.width - 0.4) / 2, 1.24, BUS.width - 0.4, 1.4, 0.06);
  }
}

/** Peint la face arrière vue de derrière. Zone [-width/2..width/2] × [0..height]. */
export function paintTail(pens = {}) {
  const { day, night, shine } = pens ?? {};

  if (day) {
    day.save();
    day.beginPath();
    day.rect(-HALF_W, BUS.floor, BUS.width, BUS.height - BUS.floor);
    day.clip();

    // 1. Fond blanc + rubans continus aux coins, bandeau haut et bas de caisse.
    day.fillStyle = WHITE;
    day.fillRect(-HALF_W, BUS.floor, BUS.width, BUS.height - BUS.floor);
    paintRibbonField(day, 'tail');

    // 2. Pavillon noir arrondi.
    day.fillStyle = ROOF_DARK;
    day.fillRect(-HALF_W, BUS.roof, BUS.width, BUS.height - BUS.roof);

    // 3. Panneau central noir (vitre arrière haute + bandeau noir de continuité avec les flancs).
    const panelW = BUS.width - 0.28;
    day.fillStyle = BLACK;
    rounded(day, -panelW / 2, SKIRT_TOP, panelW, BUS.glass[1] - SKIRT_TOP, 0.05);

    // Mots colorés suggérés en continuité dans le bas du bandeau noir.
    paintWordBand(day, -panelW / 2 + 0.22, panelW / 2 - 0.22, SKIRT_TOP, 919);

    // 4. Lunette arrière haute teintée et petite girouette arrière (indice de ligne A).
    const rearGlass = day.createLinearGradient(0, 1.56, 0, 2.48);
    rearGlass.addColorStop(0, '#1d252c');
    rearGlass.addColorStop(1, '#3c4e5b');
    day.fillStyle = rearGlass;
    rounded(day, -0.94, 1.58, 1.88, 0.88, 0.05);
    // Petite girouette arrière en haut à droite de la lunette.
    day.fillStyle = '#080a0d';
    rounded(day, 0.4, 2.12, 0.44, 0.26, 0.03);
    paintLedStrip(day, 0.46, 2.16, 0.32, 0.18, '#eef4ff', 311, 0.6);

    // 5. Feux arrière LED verticaux/anguleux caractéristiques du Lion's City.
    for (const s of [-1, 1]) {
      const fx = s > 0 ? 0.92 : -1.12;
      day.fillStyle = '#180d10';
      rounded(day, fx, 0.96, 0.2, 0.56, 0.04);
      day.fillStyle = '#d9221c';
      rounded(day, fx + 0.03, 1.18, 0.14, 0.3, 0.025);
      day.fillStyle = '#ef931c';
      rounded(day, fx + 0.03, 1.07, 0.14, 0.08, 0.02);
      day.fillStyle = '#e5ebf2';
      rounded(day, fx + 0.03, 0.99, 0.14, 0.055, 0.015);
    }
    // Troisième feu stop central en haut et feux de gabarit rouges.
    day.fillStyle = '#c81f1a';
    rounded(day, -0.2, 3.04, 0.4, 0.06, 0.02);
    for (const s of [-1, 1]) rounded(day, s > 0 ? 1.02 : -1.12, 3.04, 0.1, 0.055, 0.02);

    // 6. Emplacement de plaque d'immatriculation et catadioptres bas.
    day.fillStyle = '#e6eaf0';
    rounded(day, -0.26, 0.48, 0.52, 0.11, 0.015);
    day.strokeStyle = '#9aa3ae';
    day.lineWidth = 0.014;
    day.strokeRect(-0.26, 0.48, 0.52, 0.11);
    day.fillStyle = '#cc2620';
    for (const s of [-1, 1]) rounded(day, s > 0 ? 0.88 : -1.1, 0.38, 0.22, 0.045, 0.015);

    day.restore();
  }

  if (night) {
    // Lunette arrière faiblement éclairée par l'intérieur + girouette blanche.
    night.fillStyle = '#755939';
    rounded(night, -0.9, 1.62, 1.8, 0.8, 0.04);
    night.fillStyle = '#000';
    rounded(night, 0.4, 2.12, 0.44, 0.26, 0.03);
    paintLedStrip(night, 0.46, 2.16, 0.32, 0.18, '#ffffff', 311, 0.6);
    // Feux arrière rouges vifs + feu stop haut + gabarit.
    night.fillStyle = '#ff261c';
    for (const s of [-1, 1]) {
      const fx = s > 0 ? 0.95 : -1.09;
      rounded(night, fx, 1.18, 0.14, 0.3, 0.025);
      rounded(night, s > 0 ? 1.02 : -1.12, 3.04, 0.1, 0.055, 0.02);
    }
    rounded(night, -0.2, 3.04, 0.4, 0.06, 0.02);
    // Éclairage discret de plaque.
    night.fillStyle = '#ffe9bd';
    rounded(night, -0.22, 0.58, 0.44, 0.03, 0.01);
  }

  if (shine) {
    shine.fillStyle = '#383838';
    shine.fillRect(-HALF_W, BUS.floor, BUS.width, BUS.height - BUS.floor);
    shine.fillStyle = '#969696';
    rounded(shine, -(BUS.width - 0.28) / 2, SKIRT_TOP, BUS.width - 0.28, BUS.glass[1] - SKIRT_TOP, 0.05);
    shine.fillStyle = '#e0e0e0';
    rounded(shine, -0.94, 1.58, 1.88, 0.88, 0.05);
  }
}

/** Peint le toit vu de dessus. Zone [0..length] × [-width/2..width/2]. */
export function paintTop(pens = {}) {
  const { day, night, shine } = pens ?? {};

  if (day) {
    day.save();
    day.beginPath();
    day.rect(0, -HALF_W, BUS.length, BUS.width);
    day.clip();

    // Pavillon noir uni, légèrement plus clair au centre pour lire le galbe.
    const dome = day.createLinearGradient(0, -HALF_W, 0, HALF_W);
    dome.addColorStop(0, '#111419');
    dome.addColorStop(0.5, '#1d2229');
    dome.addColorStop(1, '#111419');
    day.fillStyle = dome;
    day.fillRect(0, -HALF_W, BUS.length, BUS.width);

    // Fin retour clair sur les bords latéraux (raccord avec le haut du bandeau blanc).
    day.fillStyle = '#d9dfe7';
    day.fillRect(0.6, -HALF_W, BUS.length - 0.8, 0.07);
    day.fillRect(0.6, HALF_W - 0.07, BUS.length - 0.8, 0.07);

    // Carénages de batteries électriques et bloc climatisation intégrés (pas de pantographe).
    day.fillStyle = '#252b34';
    rounded(day, 1.75, -0.92, 8.85, 1.84, 0.22);
    day.strokeStyle = '#111419';
    day.lineWidth = 0.04;
    for (const sx of [3.9, 6.2, 8.5]) {
      day.beginPath();
      day.moveTo(sx, -0.9);
      day.lineTo(sx, 0.9);
      day.stroke();
    }

    // Grilles de ventilation de la climatisation.
    day.fillStyle = '#14181e';
    for (const gx of [4.35, 6.65]) {
      rounded(day, gx, -0.68, 1.35, 1.36, 0.08);
      day.fillStyle = '#1e242c';
      for (let i = 0; i < 6; i += 1) {
        day.fillRect(gx + 0.1 + i * 0.2, -0.58, 0.1, 1.16);
      }
      day.fillStyle = '#14181e';
    }

    // Deux trappes de toit vitrées (avant et arrière).
    for (const hx of [2.45, 9.15]) {
      day.fillStyle = '#0d1014';
      rounded(day, hx, -0.42, 0.82, 0.84, 0.08);
      day.fillStyle = '#283640';
      rounded(day, hx + 0.07, -0.35, 0.68, 0.7, 0.05);
    }

    day.restore();
  }

  if (night) {
    // Lueur discrète par les deux trappes de toit vitrées.
    night.fillStyle = '#8b6e46';
    for (const hx of [2.45, 9.15]) {
      rounded(night, hx + 0.09, -0.33, 0.64, 0.66, 0.05);
    }
  }

  if (shine) {
    shine.fillStyle = '#525252';
    shine.fillRect(0, -HALF_W, BUS.length, BUS.width);
    shine.fillStyle = '#323232';
    rounded(shine, 1.75, -0.92, 8.85, 1.84, 0.22);
    shine.fillStyle = '#c8c8c8';
    for (const hx of [2.45, 9.15]) {
      rounded(shine, hx + 0.07, -0.35, 0.68, 0.7, 0.05);
    }
  }
}

// ---------- Miniature de profil (côté portes, avant à gauche) ----------

/** Silhouette extérieure du bus vu de profil (nez et arrière légèrement arrondis). */
function busSilhouette(pen) {
  const L = BUS.length;
  const H = BUS.height;
  const F = BUS.floor;
  pen.beginPath();
  // Bas avant légèrement relevé au bouclier.
  pen.moveTo(0.24, F);
  pen.quadraticCurveTo(0.05, F + 0.02, 0.02, F + 0.25);
  // Face avant légèrement inclinée vers l'arrière en montant, pavillon avant arrondi.
  pen.lineTo(0.04, 2.35);
  pen.quadraticCurveTo(0.07, H - 0.14, 0.56, H);
  // Ligne de toit.
  pen.lineTo(L - 0.34, H);
  // Arrondi haut-arrière.
  pen.quadraticCurveTo(L - 0.04, H - 0.04, L, H - 0.34);
  // Face arrière presque verticale, bas légèrement rentré.
  pen.lineTo(L, F + 0.18);
  pen.quadraticCurveTo(L - 0.02, F, L - 0.22, F);
  pen.closePath();
}

let cachedMaster = null;

/** Miniature du bus en profil côté portes, avant à gauche, à l'échelle des rames ; null si inconnu. */
export function busDrawing(name) {
  if (!knowsBus(name)) return null;
  const blank = (scale) => Object.assign(document.createElement('canvas'), {
    width: Math.ceil(BUS.length * scale),
    height: Math.ceil(MINI_FRAME * scale),
  });
  if (!cachedMaster) {
    const master = blank(MINI_PX);
    const pen = master.getContext('2d');
    // Repère en mètres, y vers le haut, pneus posés près du bas du cadre.
    pen.setTransform(MINI_PX, 0, 0, -MINI_PX, 0, (MINI_FRAME - 0.08) * MINI_PX);

    // Ombre légère sous le châssis, discrète sur fond clair comme sombre.
    pen.fillStyle = 'rgba(70, 78, 88, 0.45)';
    pen.fillRect(0.6, 0.12, BUS.length - 1.2, 0.18);

    // Caisse découpée dans la silhouette arrondie.
    pen.save();
    busSilhouette(pen);
    pen.clip();
    paintSide('right', { day: pen });
    // Reflet de phare à l'extrême gauche et feu arrière à l'extrême droite pour lire le sens d'un coup d'œil.
    pen.fillStyle = '#fff5cc';
    rounded(pen, 0.0, 0.52, 0.14, 0.18, 0.04);
    pen.fillStyle = '#e02820';
    rounded(pen, BUS.length - 0.14, 1.06, 0.14, 0.42, 0.04);
    pen.restore();

    // Roues complètes dépassant sous le plancher (y = 0 à 0,96 m).
    for (const axle of BUS.axles) paintWheel(pen, axle, { day: pen });

    // Fin contour neutre : la miniature reste lisible sur fond clair comme sur fond sombre.
    busSilhouette(pen);
    pen.strokeStyle = 'rgba(130, 138, 146, 0.78)';
    pen.lineWidth = 0.07;
    pen.stroke();

    cachedMaster = master;
  }
  const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
  const outScale = dpr > 1.3 ? 28 : 16;
  const canvas = blank(outScale);
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(cachedMaster, 0, 0, canvas.width, canvas.height);
  canvas.className = 'drawing';
  canvas.style.width = `${(100 * BUS.length) / LONGEST}%`;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `Dessin d’un bus ${BUS.name}`);
  return canvas;
}
