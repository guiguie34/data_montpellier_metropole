// Tifo aux armes de Montpellier : dessin original, tendu devant la tribune de la Butte Paillade.
import * as THREE from '../vendor/three/three.module.min.js';
import { breathe } from './air.js';

const INK = '#14161c';
const GOLD = '#f2c230';
const SHADE = '#c8921c';
const AZURE = '#1f5fa8';
const SILVER = '#f4f3ee';
const RED = '#cf3329';
const CREAM = '#f3dc92';
const SKIN = '#f0c9a4';
const [WIDE, HIGH] = [1000, 960]; // repère du dessin

function painter(pen) {
  const shape = (path, fill, line = 5) => {
    const p = new Path2D(path);
    if (fill) {
      pen.fillStyle = fill;
      pen.fill(p);
    }
    if (line) {
      pen.strokeStyle = INK;
      pen.lineWidth = line;
      pen.stroke(p);
    }
  };
  /** Dessine à gauche puis en miroir à droite. */
  const both = (draw) => {
    draw();
    pen.save();
    pen.translate(WIDE, 0);
    pen.scale(-1, 1);
    draw();
    pen.restore();
  };
  return { shape, both };
}

function laurel(pen, { shape }) {
  const stem = Array.from({ length: 15 }, (_, i) => {
    const t = i / 14;
    return [235 - 175 * Math.sin(Math.PI * (0.12 + 0.76 * t)) + 45 * t, 800 - 690 * t];
  });
  shape(`M${stem.map((p) => p.join(' ')).join('L')}`, null, 12);
  stem.forEach(([x, y], i) => {
    if (!i) return;
    const [px, py] = stem[i - 1];
    const way = Math.atan2(y - py, x - px);
    const size = 1 - 0.3 * (i / 14);
    for (const side of [-1, 1]) {
      pen.save();
      pen.translate(x, y);
      pen.rotate(way + side * 0.72);
      pen.scale(size, size * side);
      shape('M0 0C22 -30 70 -34 104 -4C74 26 26 24 0 0Z', GOLD, 6);
      shape('M10 0Q50 -10 88 -4', null, 3);
      pen.restore();
    }
  });
  pen.save();
  pen.translate(...stem.at(-1));
  pen.rotate(-1.1);
  shape('M0 0C20 -26 60 -28 88 -2C62 22 22 20 0 0Z', GOLD, 6);
  pen.restore();
}

function shield(pen, { shape }) {
  const edge = 'M190 118Q345 128 500 62Q655 128 810 118L810 520C810 690 660 770 500 830C340 770 190 690 190 520Z';
  shape(edge, AZURE, 36);
  pen.strokeStyle = GOLD;
  pen.lineWidth = 22;
  pen.stroke(new Path2D(edge));
  shape(edge, null, 3);
}

/** Lettres onciales d'argent : un A à barre haute et un M rond. */
function letters(pen) {
  const strokes = [
    ['M262 210Q300 186 352 200', 13], ['M318 200Q286 250 262 306', 13], ['M322 200Q340 258 356 306', 24], ['M286 262L342 262', 11],
    ['M244 308L284 308', 11], ['M336 308L378 308', 11],
    ['M690 196L690 306', 20], ['M690 206Q628 196 634 262Q638 300 660 306', 18], ['M690 206Q752 196 746 262Q742 300 722 306', 18],
    ['M662 306L640 312', 10], ['M720 306L744 312', 10], ['M672 308L708 308', 11],
  ];
  pen.lineCap = 'round';
  for (const [color, extra] of [[INK, 9], [SILVER, 0]]) {
    pen.strokeStyle = color;
    for (const [path, wide] of strokes) {
      pen.lineWidth = wide + extra;
      pen.stroke(new Path2D(path));
    }
  }
  pen.lineCap = 'butt';
}

const lancet = (x, y, w, h) => `M${x} ${y + h}L${x} ${y + w * 0.7}Q${x + w * 0.1} ${y + w * 0.2} ${x + w / 2} ${y}Q${x + w * 0.9} ${y + w * 0.2} ${x + w} ${y + w * 0.7}L${x + w} ${y + h}Z`;

/** Trône gothique : pavillon central et deux ailes à lancettes. */
function throne({ shape, both }) {
  both(() => {
    shape('M268 700L268 420L418 420L418 700Z', GOLD);
    for (const x of [262, 332, 402]) shape(`M${x} 424L${x + 11} 372L${x + 22} 424Z`, GOLD, 4);
    shape('M258 420L424 420L424 440L258 440Z', SHADE, 4);
    shape('M258 552L424 552L424 570L258 570Z', SHADE, 4);
    for (const y of [456, 584]) for (const x of [284, 350]) {
      shape(lancet(x, y, 50, 86), AZURE, 5);
      shape(`M${x + 25} ${y + 8}L${x + 25} ${y + 86}`, null, 4);
      shape(`M${x + 15} ${y + 40}a10 10 0 1 0 20 0a10 10 0 1 0 -20 0`, GOLD, 3);
    }
    shape('M238 700L430 700L430 730L238 730Z', GOLD);
    shape('M396 700L396 330L426 330L426 700Z', GOLD);
    shape('M390 332L411 262L432 332Z', GOLD);
  });
  shape('M420 730L420 360L500 232L580 360L580 730Z', GOLD, 6);
  shape(lancet(436, 288, 128, 400), SHADE, 5);
  shape('M500 232L500 190M486 206L514 206', null, 8);
  for (const [x, y] of [[440, 326], [470, 278], [530, 278], [560, 326]]) shape(`M${x - 9} ${y}a9 9 0 1 0 18 0a9 9 0 1 0 -18 0`, GOLD, 4);
  shape('M400 730L600 730L616 762L384 762Z', GOLD);
}

function virgin({ shape }) {
  shape('M448 350a52 52 0 1 0 104 0a52 52 0 1 0 -104 0', GOLD, 5); // nimbe
  shape('M466 334Q464 402 446 430L554 430Q536 402 534 334Q500 300 466 334Z', AZURE); // voile
  shape('M474 346Q472 398 500 404Q528 398 526 346Q500 322 474 346Z', SKIN, 4);
  shape('M486 360L494 360M506 360L514 360M492 386Q500 391 508 386M500 362L497 375', null, 3);
  shape('M470 330L464 294L483 310L500 286L517 310L536 294L530 330Q500 318 470 330Z', GOLD, 5);
  // Robe rouge, manteau bleu ouvert sur les genoux.
  shape('M462 420Q500 404 538 420L560 560L584 744Q500 764 416 744L440 560Z', RED);
  shape('M462 418Q428 452 422 540Q410 640 392 740Q428 758 452 748Q452 650 474 580Q456 500 482 428Z', '#2f78c4');
  shape('M538 418Q574 452 580 540Q592 640 610 740Q572 758 548 748Q556 650 532 596Q548 500 518 428Z', '#2f78c4');
  for (const fold of ['M486 610Q478 680 482 746', 'M512 612Q520 680 516 748', 'M428 640Q420 690 416 738', 'M578 640Q584 690 588 738']) shape(fold, null, 4);
  shape('M452 500Q470 540 512 536L510 516Q480 514 468 484Z', '#2f78c4', 4);
  shape('M508 516a13 11 0 1 0 26 0a13 11 0 1 0 -26 0', SKIN, 3);
  // L'Enfant, assis sur le bras gauche.
  shape('M532 420a30 30 0 1 0 60 0a30 30 0 1 0 -60 0', GOLD, 4);
  shape('M544 420Q544 444 562 446Q580 444 580 420Q562 396 544 420Z', SKIN, 4);
  shape('M543 416Q562 388 581 416Q574 404 562 406Q550 404 543 416Z', '#7a4a1e', 3);
  shape('M540 450Q562 438 584 450L596 540Q562 556 528 540Z', CREAM);
  shape('M540 462Q520 470 514 452L522 446Q532 456 544 450Z', SKIN, 4);
  shape('M552 462L548 536M572 462L578 536', null, 3);
}

/** Banderole et devise, le texte posé lettre à lettre sur la courbe. */
function ribbon(pen, { shape, both }) {
  both(() => {
    shape('M150 800L58 838L96 866L44 910L176 912L214 850Z', CREAM, 7);
    shape('M150 800L214 850L176 912L150 880Z', SHADE, 6);
  });
  shape('M140 748Q320 820 500 822Q680 820 860 748L880 862Q690 946 500 948Q310 946 120 862Z', CREAM, 8);
  pen.fillStyle = INK;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  const line = (text, y, bend, width) => {
    pen.font = '700 47px "Archivo", sans-serif';
    const sizes = [...text].map((c) => pen.measureText(c).width + 3);
    const stretch = width / sizes.reduce((a, b) => a + b);
    let x = 500 - width / 2;
    [...text].forEach((letter, i) => {
      const middle = x + (sizes[i] * stretch) / 2;
      const off = (middle - 500) / 360;
      pen.save();
      pen.translate(middle, y - bend * off * off);
      pen.rotate(-Math.atan((2 * bend * off) / 360));
      pen.fillText(letter, 0, 0);
      pen.restore();
      x += sizes[i] * stretch;
    });
  };
  line('VIRGO MATER NATUM ORA', 857, 68, 650);
  line('UT NOS JUVET OMNI HORA', 911, 74, 670);
}

/** Toile de `width` mètres, bord haut à l'origine, face vers +z. */
export function tifo(width) {
  const scale = 1.6;
  const canvas = Object.assign(document.createElement('canvas'), { width: WIDE * scale, height: HIGH * scale });
  const pen = canvas.getContext('2d');
  pen.scale(scale, scale);
  pen.lineJoin = 'round';
  const tools = painter(pen);
  tools.both(() => laurel(pen, tools));
  shield(pen, tools);
  throne(tools);
  letters(pen);
  virgin(tools);
  ribbon(pen, tools);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const height = (width * HIGH) / WIDE;
  const cloth = new THREE.PlaneGeometry(width, height, 40, 24).translate(0, -height / 2, 0);
  const { position } = cloth.attributes;
  for (let i = 0; i < position.count; i += 1) { // plis souples, plus amples vers le bas
    const [x, y] = [position.getX(i), position.getY(i)];
    position.setZ(i, (0.06 + 0.2 * (-y / height)) * Math.sin(x * 1.3 + 0.4 * Math.sin(y * 0.5)));
  }
  cloth.computeVertexNormals();
  const material = breathe(new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide }), 'tifo');
  material.userData.maps = [map];
  const mesh = new THREE.Mesh(cloth, material);
  mesh.receiveShadow = true;
  return mesh;
}
