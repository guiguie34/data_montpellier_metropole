import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCorridors } from '../web/corridors.js';

const EARTH_M = 6_371_000;
const RAD = Math.PI / 180;
const LON0 = 3.8767;
const LAT0 = 43.6109;
const KX = EARTH_M * RAD * Math.cos(LAT0 * RAD);
const KY = EARTH_M * RAD;

/** Convertit un point local (est, nord) en mètres autour de Montpellier vers [lon, lat]. */
const ll = (east, north) => [LON0 + east / KX, LAT0 + north / KY];

/** Convertit [lon, lat] vers (est, nord) en mètres locaux. */
const xy = ([lon, lat]) => [(lon - LON0) * KX, (lat - LAT0) * KY];

/** Distance en mètres entre deux points [lon, lat]. */
const distM = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY);

/**
 * Calcule le vecteur physique de décalage latéral (unitaire × slot) d'une feature à son premier segment,
 * en convention MapLibre : slot positif = à droite du sens de la géométrie.
 */
function physicalShift(feature) {
  const [a, b] = feature.geometry.coordinates;
  const [ax, ay] = xy(a);
  const [bx, by] = xy(b);
  const len = Math.hypot(bx - ax, by - ay);
  const tx = (bx - ax) / len;
  const ty = (by - ay) / len;
  // Droite de (tx, ty) en repère (est, nord) : (ty, -tx).
  return [ty * feature.properties.slot, -tx * feature.properties.slot];
}

/** Vérifie qu'un nombre a au plus 6 décimales. */
const hasAtMost6Decimals = (v) => Math.abs(v * 1e6 - Math.round(v * 1e6)) < 1e-6;

test('deux lignes parallèles puis séparées : axe commun, slots, transition douce et jointive', () => {
  // Ligne 1 : droite vers l'est de x=0 à x=800 à y=0.
  // Ligne 2 : parallèle à y=8 sur [0, 400] puis s'écarte jusqu'à y=120 sur [400, 800].
  const l1 = { id: '1', color: '#005CA9', paths: [[ll(0, 0), ll(400, 0), ll(800, 0)]] };
  const l2 = { id: '2', color: '#EF7D00', paths: [[ll(0, 8), ll(400, 8), ll(500, 120), ll(800, 120)]] };

  const { features } = buildCorridors([l1, l2]);
  const f1 = features.filter((f) => f.properties.line === '1');
  const f2 = features.filter((f) => f.properties.line === '2');

  assert.ok(f1.length >= 8, `transition attendue sur ligne 1 (eu ${f1.length} features)`);
  assert.ok(f2.length >= 8, `transition attendue sur ligne 2 (eu ${f2.length} features)`);

  // Début partagé : shared=2, slots -0,5 et +0,5.
  assert.equal(f1[0].properties.shared, 2);
  assert.equal(f1[0].properties.slot, -0.5);
  assert.equal(f2[0].properties.shared, 2);
  assert.equal(f2[0].properties.slot, 0.5);

  // Axe commun sur le tronçon partagé : la ligne 2 est rabattue sur y=0 (axe de la ligne 1).
  const [, y2Start] = xy(f2[0].geometry.coordinates[0]);
  assert.ok(Math.abs(y2Start) < 1, `ligne 2 attendue sur l'axe y=0, eu y=${y2Start.toFixed(2)}`);

  // Fin séparée : shared=1, slot=0, et la ligne 2 retrouve son tracé réel y=120.
  assert.equal(f1.at(-1).properties.shared, 1);
  assert.equal(f1.at(-1).properties.slot, 0);
  assert.equal(f2.at(-1).properties.shared, 1);
  assert.equal(f2.at(-1).properties.slot, 0);
  const [, y2End] = xy(f2.at(-1).geometry.coordinates.at(-1));
  assert.ok(Math.abs(y2End - 120) < 1, `fin ligne 2 attendue à y=120, eu ${y2End.toFixed(2)}`);

  // Jointivité exacte entre features consécutives et coordonnées à 6 décimales.
  for (const list of [f1, f2]) {
    for (let i = 1; i < list.length; i += 1) {
      assert.deepEqual(list[i - 1].geometry.coordinates.at(-1), list[i].geometry.coordinates[0]);
    }
    for (const feat of list) {
      for (const [lon, lat] of feat.geometry.coordinates) {
        assert.ok(hasAtMost6Decimals(lon) && hasAtMost6Decimals(lat));
      }
    }
  }
});

test('mêmes voies tracées en sens inverse : chaque ligne garde son côté physique', () => {
  // Ligne 1 vers l'est, Ligne 2 vers l'ouest sur le même axe (écart 6 m).
  const l1 = { id: '1', paths: [[ll(0, 0), ll(600, 0)]] };
  const l2 = { id: '2', paths: [[ll(600, 6), ll(0, 6)]] };

  const { features, locate } = buildCorridors([l1, l2]);
  const f1 = features.find((f) => f.properties.line === '1' && f.properties.shared === 2);
  const f2 = features.find((f) => f.properties.line === '2' && f.properties.shared === 2);
  assert.ok(f1 && f2);

  // Ligne 1 (vers l'est, slot -0,5) -> décalée au nord (+0,5).
  // Ligne 2 (vers l'ouest, slot -0,5 à droite de l'ouest = au sud) -> décalée au sud (-0,5).
  const [, sy1] = physicalShift(f1);
  const [, sy2] = physicalShift(f2);
  assert.ok(sy1 > 0.4, `ligne 1 attendue au nord, eu ${sy1}`);
  assert.ok(sy2 < -0.4, `ligne 2 attendue au sud, eu ${sy2}`);

  // Cohérence entre features et locate dans les deux sens de marche.
  const mid = ll(300, 0);
  // Cap 90° (est) : droite = sud (-y). Ligne 1 au nord -> slot = -0,5 ; Ligne 2 au sud -> slot = +0,5.
  assert.ok(Math.abs(locate('1', mid, 90).slot - -0.5) < 0.01);
  assert.ok(Math.abs(locate('2', mid, 90).slot - 0.5) < 0.01);
  // Cap 270° (ouest) : droite = nord (+y). Ligne 1 au nord -> slot = +0,5 ; Ligne 2 au sud -> slot = -0,5.
  assert.ok(Math.abs(locate('1', mid, 270).slot - 0.5) < 0.01);
  assert.ok(Math.abs(locate('2', mid, 270).slot - -0.5) < 0.01);
});

test('croisement perpendiculaire non partagé', () => {
  const l1 = { id: '1', paths: [[ll(-300, 0), ll(300, 0)]] };
  const l2 = { id: '2', paths: [[ll(0, -300), ll(0, 300)]] };

  const { features, locate } = buildCorridors([l1, l2]);
  for (const f of features) {
    assert.equal(f.properties.shared, 1);
    assert.equal(f.properties.slot, 0);
  }
  assert.equal(locate('1', ll(0, 0), 90).slot, 0);
  assert.equal(locate('2', ll(0, 0), 0).slot, 0);
});

test('trois lignes parallèles : slots -1, 0, +1 et ordre stable quel que soit le sens', () => {
  const l1 = { id: '1', paths: [[ll(0, 0), ll(600, 0)]] };
  const l2 = { id: '2', paths: [[ll(600, 5), ll(0, 5)]] }; // sens inverse
  const l3 = { id: '3', paths: [[ll(0, -5), ll(600, -5)]] };

  const { features, locate } = buildCorridors([l3, l1, l2]); // ordre d'entrée mélangé
  const shifts = {};
  for (const id of ['1', '2', '3']) {
    const feat = features.find((f) => f.properties.line === id);
    assert.equal(feat.properties.shared, 3);
    shifts[id] = physicalShift(feat)[1];
  }
  // Ligne 1 au nord (+1), ligne 2 au centre (0), ligne 3 au sud (-1).
  assert.ok(Math.abs(shifts['1'] - 1) < 0.01);
  assert.ok(Math.abs(shifts['2'] - 0) < 0.01);
  assert.ok(Math.abs(shifts['3'] - -1) < 0.01);

  // Vérification de locate au milieu, cap est (90° -> droite = sud).
  assert.ok(Math.abs(locate('1', ll(300, 0), 90).slot - -1) < 0.01);
  assert.ok(Math.abs(locate('2', ll(300, 0), 90).slot - 0) < 0.01);
  assert.ok(Math.abs(locate('3', ll(300, 0), 90).slot - 1) < 0.01);
});

test('locate avec cap opposé donne un slot opposé, et hors portée renvoie zéro', () => {
  const l1 = { id: '1', paths: [[ll(0, 0), ll(500, 0)]] };
  const l2 = { id: '2', paths: [[ll(0, 4), ll(500, 4)]] };
  const { locate } = buildCorridors([l1, l2]);

  const fwd = locate('1', ll(250, 0), 90);
  const rev = locate('1', ll(250, 0), 270);
  assert.notEqual(fwd.slot, 0);
  assert.ok(Math.abs(fwd.slot + rev.slot) < 1e-9);

  // Ligne inconnue ou point à plus de 60 m.
  assert.deepEqual(locate('99', ll(250, 0), 90), { slot: 0, snap: [0, 0] });
  assert.deepEqual(locate('1', ll(250, 75), 90), { slot: 0, snap: [0, 0] });
});

test('snap laisse 2 m de son côté et sépare les deux sens de circulation', () => {
  // Une ligne à double voie (sens aller à y=0, sens retour à y=4 -> une seule géométrie à y=0).
  const l1 = { id: '1', paths: [[ll(0, 0), ll(500, 0)], [ll(500, 4), ll(0, 4)]] };
  const { features, locate } = buildCorridors([l1]);
  assert.equal(features.length, 1, 'deux sens proches doivent donner une seule géométrie');

  // Tram sur la voie 0 (y=0) : déjà sur l'axe -> snap nul.
  const onAxis = locate('1', ll(250, 0), 90);
  assert.deepEqual(onAxis.snap, [0, 0]);

  // Tram sur la voie retour (y=4) : ramené à 2 m au nord de l'axe -> séparé de 2 m de y=0.
  const oppTrack = locate('1', ll(250, 4), 270);
  assert.ok(Math.abs(oppTrack.snap[0]) < 1e-6);
  assert.ok(Math.abs(oppTrack.snap[1] - -2) < 0.05, `snap nord attendu -2, eu ${oppTrack.snap[1]}`);
  const finalY = 4 + oppTrack.snap[1];
  assert.ok(Math.abs(finalY - 2) < 0.05);

  // Deux trams symétriques à ±10 m de l'axe : ramenés à +2 m et -2 m (4 m d'écart).
  const north = locate('1', ll(250, 10), 270);
  const south = locate('1', ll(250, -10), 90);
  assert.ok(Math.abs(10 + north.snap[1] - 2) < 0.05);
  assert.ok(Math.abs(-10 + south.snap[1] - -2) < 0.05);

  // Déjà à moins de 2 m (1,2 m) : aucun déplacement.
  const close = locate('1', ll(250, 1.2), 270);
  assert.deepEqual(close.snap, [0, 0]);
});

test('continuité de locate le long d’une voie sans saut', () => {
  const l1 = { id: '1', paths: [[ll(0, 0), ll(800, 0)]] };
  const l2 = { id: '2', paths: [[ll(0, 6), ll(400, 6), ll(500, 120), ll(800, 120)]] };
  const { locate } = buildCorridors([l1, l2]);

  let prev = locate('1', ll(10, 1), 90);
  for (let x = 12; x <= 790; x += 2) {
    const cur = locate('1', ll(x, 1), 90);
    assert.ok(
      Math.abs(cur.slot - prev.slot) < 0.05,
      `saut de slot à x=${x} : ${prev.slot} -> ${cur.slot}`,
    );
    assert.ok(
      Math.hypot(cur.snap[0] - prev.snap[0], cur.snap[1] - prev.snap[1]) < 0.5,
      `saut de snap à x=${x}`,
    );
    prev = cur;
  }
});

test('marks : un repère par faisceau distinct, posé sur l’axe, arrêts bus ignorés', () => {
  // Lignes 1 et 2 partagent un tronçon est-ouest ; ligne 3 croise perpendiculairement en x=300.
  const l1 = { id: '1', paths: [[ll(0, 0), ll(600, 0)]] };
  const l2 = { id: '2', paths: [[ll(0, 6), ll(600, 6)]] };
  const l3 = { id: '3', paths: [[ll(300, -300), ll(300, 300)]] };
  const { marks } = buildCorridors([l1, l2, l3]);

  const stops = [
    { id: 'S1', name: 'Tronc commun', lines: ['1', '2', '15'], lon: ll(150, 4)[0], lat: ll(150, 4)[1] },
    { id: 'S2', name: 'Croisement', lines: ['1', '2', '3'], lon: ll(300, 2)[0], lat: ll(300, 2)[1] },
    { id: 'S3', name: 'Bus seul', lines: ['15', 'Amigo'], lon: ll(100, 50)[0], lat: ll(100, 50)[1] },
  ];

  const out = marks(stops);
  // S3 ignoré ; S1 donne 1 repère (faisceau 1+2) ; S2 donne 2 repères (faisceau 1+2 et ligne 3).
  assert.equal(out.length, 3);
  assert.equal(out.filter((m) => m.id === 'S3').length, 0);

  const m1 = out.find((m) => m.id === 'S1');
  assert.equal(m1.count, 2);
  assert.deepEqual(m1.lines, ['1', '2']);
  assert.ok(Math.abs(xy([m1.lon, m1.lat])[1]) < 1, 'repère posé sur l’axe y=0');
  assert.ok(Math.abs(m1.bearing - 90) < 1, `cap attendu ~90°, eu ${m1.bearing}`);

  const m2 = out.filter((m) => m.id === 'S2');
  assert.equal(m2.length, 2);
  const m2Shared = m2.find((m) => m.count === 2);
  const m2Cross = m2.find((m) => m.count === 1);
  assert.ok(m2Shared && m2Cross);
  assert.deepEqual(m2Shared.lines, ['1', '2']);
  assert.deepEqual(m2Cross.lines, ['3']);
  assert.ok(Math.abs(m2Cross.bearing - 0) < 1 || Math.abs(m2Cross.bearing - 360) < 1);
});

test('fermeture d’une boucle : déduplication et fermeture exacte', () => {
  // Boucle circulaire (rayon 200 m) dans les deux sens, écartée de 4 m.
  const circle = (r, reverse = false) => {
    const pts = [];
    const steps = 64;
    for (let i = 0; i <= steps; i += 1) {
      const a = ((reverse ? steps - i : i) / steps) * Math.PI * 2;
      pts.push(ll(Math.cos(a) * r, Math.sin(a) * r));
    }
    return pts;
  };
  const l4 = { id: '4', paths: [circle(200, false), circle(204, true)] };
  const { features } = buildCorridors([l4]);

  // Une seule boucle fermée, dernier point === premier point.
  assert.equal(features.length, 1);
  const coords = features[0].geometry.coordinates;
  assert.deepEqual(coords[0], coords.at(-1));
  assert.equal(distM(coords[0], coords.at(-1)), 0);
});

test('branches et partages courts : branche conservée sans trou, partage < 160 m ignoré', () => {
  // Ligne 3 à deux branches qui divergent après x=300 (raccord sans trou).
  const branchA = [ll(0, 0), ll(300, 0), ll(600, 0)];
  const branchB = [ll(0, 4), ll(300, 4), ll(600, 200)];
  const l3 = { id: '3', paths: [branchA, branchB] };

  // Ligne 1 longe la ligne 3 sur seulement 80 m (< 160 m) : ne doit pas créer de partage.
  const l1 = { id: '1', paths: [[ll(50, -100), ll(100, 0), ll(180, 0), ll(230, -100)]] };

  const { features } = buildCorridors([l1, l3]);
  const f3 = features.filter((f) => f.properties.line === '3');
  const f1 = features.filter((f) => f.properties.line === '1');

  // Partage court (< 160 m) supprimé.
  assert.ok(f1.every((f) => f.properties.shared === 1 && f.properties.slot === 0));
  assert.ok(f3.every((f) => f.properties.shared === 1 && f.properties.slot === 0));

  // Les deux extrémités des branches de la ligne 3 sont bien couvertes (x=600, y=0 et y=200).
  const allPts3 = f3.flatMap((f) => f.geometry.coordinates);
  assert.ok(allPts3.some((p) => distM(p, ll(600, 0)) < 2));
  assert.ok(allPts3.some((p) => distM(p, ll(600, 200)) < 2));

  // La branche secondaire se raccorde exactement sur le tronc (écart 0 m).
  assert.equal(f3.length, 2);
  const branchStart = f3[1].geometry.coordinates[0];
  const [, by] = xy(branchStart);
  assert.ok(Math.abs(by) < 1, `raccord branche attendu sur y=0, eu y=${by.toFixed(2)}`);
});

test('boucle partiellement partagée, comblement d’un trou court (< 160 m) et entrée vide', () => {
  // Boucle rectangulaire de 400 m × 400 m partageant son côté sud (400 m) avec la ligne 1.
  const loop = [ll(0, 0), ll(400, 0), ll(400, 400), ll(0, 400), ll(0, 0)];
  const l1 = { id: '1', paths: [[ll(-100, 3), ll(500, 3)]] };
  const l4 = { id: '4', paths: [loop] };
  const { features } = buildCorridors([l1, l4]);
  const f4 = features.filter((f) => f.properties.line === '4');
  assert.ok(f4.length > 1);
  // Jointivité sur tout le tour et fermeture exacte.
  for (let i = 1; i < f4.length; i += 1) {
    assert.deepEqual(f4[i - 1].geometry.coordinates.at(-1), f4[i].geometry.coordinates[0]);
  }
  assert.deepEqual(f4.at(-1).geometry.coordinates.at(-1), f4[0].geometry.coordinates[0]);

  // Trou court (80 m < 160 m) au milieu d'un tronc commun de 700 m : comblé sans rupture.
  const a = { id: '1', paths: [[ll(0, 0), ll(700, 0)]] };
  const b = {
    id: '2',
    paths: [[ll(0, 5), ll(300, 5), ll(320, 40), ll(360, 40), ll(380, 5), ll(700, 5)]],
  };
  const bridged = buildCorridors([a, b]);
  const fb = bridged.features.filter((f) => f.properties.line === '2');
  assert.ok(fb.every((f) => f.properties.shared === 2), 'le trou de 80 m doit être comblé');

  // Entrée vide : aucune exception.
  const empty = buildCorridors([]);
  assert.deepEqual(empty.features, []);
  assert.deepEqual(empty.marks([{ id: '1', name: 'X', lines: ['1'], lon: LON0, lat: LAT0 }]), []);
  assert.deepEqual(empty.locate('1', [LON0, LAT0], 0), { slot: 0, snap: [0, 0] });
});

test('ligne A (Bustram) partagée avec 1 et 4 près de Place de l’Europe : ordre 1, 4, A et séparation', () => {
  // Autour de Place de l'Europe : 1 et 4 longent l'axe nord-sud (x=0, y de 300 à -300),
  // la ligne A partage 350 m de ce tronc commun puis bifurque vers l'est (Pont Juvénal).
  const l1 = { id: '1', paths: [[ll(0, 300), ll(0, -300)]] };
  const l4 = { id: '4', paths: [[ll(5, -300), ll(5, 300)]] }; // sens inverse
  const lA = { id: 'A', paths: [[ll(-6, 200), ll(-6, -150), ll(120, -220), ll(450, -250)]] };

  const { features, locate, marks } = buildCorridors([lA, l4, l1]);
  const f1 = features.filter((f) => f.properties.line === '1');
  const f4 = features.filter((f) => f.properties.line === '4');
  const fA = features.filter((f) => f.properties.line === 'A');

  // Sur le tronc commun : faisceau de 3 lignes rangées dans l'ordre 1 (-1), 4 (0), A (+1).
  const plateau = (list) => list.filter((f) => f.properties.shared === 3)
    .sort((a, b) => distM(b.geometry.coordinates[0], b.geometry.coordinates.at(-1))
      - distM(a.geometry.coordinates[0], a.geometry.coordinates.at(-1)))[0];
  const shared1 = plateau(f1);
  const shared4 = plateau(f4);
  const sharedA = plateau(fA);
  assert.ok(shared1 && shared4 && sharedA, 'faisceau 1 + 4 + A attendu');

  // Cap sud (180°) : droite = ouest (-x). Ordre physique est -> ouest : 1 (+1), 4 (0), A (-1).
  assert.ok(Math.abs(physicalShift(shared1)[0] - 1) < 0.01);
  assert.ok(Math.abs(physicalShift(shared4)[0] - 0) < 0.01);
  assert.ok(Math.abs(physicalShift(sharedA)[0] - -1) < 0.01);

  // locate sur le tronc commun au sud (cap 180°) et au nord (cap 0°).
  const mid = ll(0, 20);
  assert.ok(Math.abs(locate('1', mid, 180).slot - -1) < 0.01);
  assert.ok(Math.abs(locate('4', mid, 180).slot - 0) < 0.01);
  assert.ok(Math.abs(locate('A', mid, 180).slot - 1) < 0.01);
  assert.ok(Math.abs(locate('A', mid, 0).slot - -1) < 0.01);

  // Après la bifurcation vers Pont Juvénal, la ligne A redevient seule (shared=1, slot=0).
  assert.equal(fA.at(-1).properties.shared, 1);
  assert.equal(fA.at(-1).properties.slot, 0);
  assert.equal(locate('A', ll(350, -240), 95).slot, 0);

  // Arrêts : barrette à 3 voies à Place de l'Europe, point seul à Pont Juvénal.
  const out = marks([
    { id: '16137', name: "Place de l'Europe", lines: ['1', '4', 'A', '14'], lon: ll(2, 20)[0], lat: ll(2, 20)[1] },
    { id: '16136', name: 'Pont Juvénal', lines: ['14', '16', 'A'], lon: ll(350, -240)[0], lat: ll(350, -240)[1] },
  ]);
  const europe = out.find((m) => m.id === '16137');
  const juvenal = out.find((m) => m.id === '16136');
  assert.ok(europe && juvenal);
  assert.equal(europe.count, 3);
  assert.deepEqual(europe.lines, ['1', '4', 'A']);
  assert.equal(juvenal.count, 1);
  assert.deepEqual(juvenal.lines, ['A']);
});

