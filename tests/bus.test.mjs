import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUS, busDrawing, knowsBus, paintNose, paintSide, paintTail, paintTop,
} from '../web/bus.js';
import { tramDrawing } from '../web/drawings.js';

/** Faux contexte Canvas 2D qui enregistre chaque appel de dessin et de style. */
function fakePen() {
  const ops = [];
  const state = {
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
  };
  const stack = [];
  const record = (op, args) => {
    ops.push({
      op,
      args: args.map((v) => (typeof v === 'number' ? Math.round(v * 1e5) / 1e5 : v)),
      fillStyle: typeof state.fillStyle === 'object' ? state.fillStyle.stops : state.fillStyle,
      strokeStyle: typeof state.strokeStyle === 'object' ? state.strokeStyle.stops : state.strokeStyle,
      lineWidth: state.lineWidth,
    });
  };
  const pen = {
    ops,
    get fillStyle() { return state.fillStyle; },
    set fillStyle(v) { state.fillStyle = v; },
    get strokeStyle() { return state.strokeStyle; },
    set strokeStyle(v) { state.strokeStyle = v; },
    get lineWidth() { return state.lineWidth; },
    set lineWidth(v) { state.lineWidth = v; },
    get lineCap() { return state.lineCap; },
    set lineCap(v) { state.lineCap = v; },
    get lineJoin() { return state.lineJoin; },
    set lineJoin(v) { state.lineJoin = v; },
    get globalAlpha() { return state.globalAlpha; },
    set globalAlpha(v) { state.globalAlpha = v; },
    imageSmoothingQuality: 'high',
    save() { stack.push({ ...state }); ops.push({ op: 'save' }); },
    restore() { Object.assign(state, stack.pop() ?? {}); ops.push({ op: 'restore' }); },
    createLinearGradient(x0, y0, x1, y1) {
      const stops = [`L(${x0},${y0},${x1},${y1})`];
      return { stops, addColorStop(t, c) { stops.push(`${t}:${c}`); } };
    },
    createRadialGradient(x0, y0, r0, x1, y1, r1) {
      const stops = [`R(${x0},${y0},${r0},${x1},${y1},${r1})`];
      return { stops, addColorStop(t, c) { stops.push(`${t}:${c}`); } };
    },
  };
  for (const name of [
    'setTransform', 'translate', 'scale', 'rotate', 'beginPath', 'closePath',
    'moveTo', 'lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'arc', 'ellipse',
    'rect', 'roundRect', 'clip', 'fill', 'stroke', 'fillRect', 'strokeRect', 'drawImage',
  ]) {
    pen[name] = (...args) => record(name, args);
  }
  return pen;
}

/** Installe un faux `document` minimal le temps d'un test de miniature. */
function withFakeDom(fn) {
  const prevDoc = globalThis.document;
  const prevDpr = globalThis.devicePixelRatio;
  globalThis.devicePixelRatio = 2;
  globalThis.document = {
    createElement(tag) {
      const attrs = new Map();
      const ctx = fakePen();
      return {
        tagName: tag.toUpperCase(),
        width: 0,
        height: 0,
        className: '',
        style: {},
        attrs,
        getContext() { return ctx; },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k); },
      };
    },
  };
  try {
    return fn();
  } finally {
    globalThis.document = prevDoc;
    globalThis.devicePixelRatio = prevDpr;
  }
}

test('cotes officielles et bornes géométriques de BUS', () => {
  assert.equal(BUS.name, "Lion's City 12 E");
  assert.equal(BUS.length, 12.2);
  assert.equal(BUS.width, 2.55);
  assert.equal(BUS.height, 3.32);
  assert.equal(BUS.floor, 0.3);
  assert.deepEqual(BUS.axles, [2.775, 8.78]);
  assert.equal(BUS.wheel, 0.48);

  assert.ok(knowsBus("Lion's City 12 E"));
  assert.ok(!knowsBus('Citadis 302'));
  assert.ok(!knowsBus(''));

  // Hauteurs ordonnées : plancher < bas vitre < haut vitre < bandeau toit <= hauteur totale.
  const [gLow, gHigh] = BUS.glass;
  assert.ok(BUS.floor < gLow && gLow < gHigh && gHigh < BUS.roof && BUS.roof <= BUS.height);

  // Trois portes doubles, dans les bornes, encadrant exactement les deux essieux.
  assert.equal(BUS.doors.length, 3);
  const [frontAxle, rearAxle] = BUS.axles;
  const [dFront, dMid, dRear] = BUS.doors;
  for (const [from, to] of BUS.doors) {
    assert.ok(from > 0 && to < BUS.length && to - from >= 1.1 && to - from <= 1.6);
  }
  assert.ok(dFront[1] < frontAxle - BUS.wheel, 'porte avant devant la roue avant');
  assert.ok(dMid[0] > frontAxle + BUS.wheel && dMid[1] < rearAxle - BUS.wheel, 'porte milieu entre les deux roues');
  assert.ok(dRear[0] > rearAxle + BUS.wheel, 'porte arrière derrière la roue arrière');

  // Baies côté portes dans les bornes et sans chevauchement avec les portes.
  assert.ok(BUS.windows.length >= 3);
  for (const [wFrom, wTo] of BUS.windows) {
    assert.ok(wFrom > 0 && wTo < BUS.length && wTo > wFrom);
    for (const [dFrom, dTo] of BUS.doors) {
      assert.ok(wTo <= dFrom || wFrom >= dTo, `baie [${wFrom},${wTo}] chevauche porte [${dFrom},${dTo}]`);
    }
  }
});

test('portes peintes uniquement à droite, aucune porte à gauche', () => {
  const rightDay = fakePen();
  const leftDay = fakePen();
  paintSide('right', { day: rightDay });
  paintSide('left', { day: leftDay });

  // Une porte descend presque au plancher (y ≈ floor + 0,15 < 0,6), jamais une baie vitrée (y >= glass[0]).
  const lowGlass = (pen) => pen.ops.filter(
    (o) => o.op === 'roundRect' && o.args[1] < 0.6 && o.args[3] > 1.5,
  );
  const rightLow = lowGlass(rightDay);
  const leftLow = lowGlass(leftDay);

  assert.ok(rightLow.length >= 6, `attendu 3 portes × 2 vantaux à droite (eu ${rightLow.length})`);
  assert.equal(leftLow.length, 0, `aucune porte attendue à gauche (eu ${leftLow.length})`);

  // Chaque porte de BUS.doors a bien ses deux vantaux dans sa zone horizontale.
  for (const [from, to] of BUS.doors) {
    const inside = rightLow.filter((o) => o.args[0] >= from - 0.05 && o.args[0] + o.args[2] <= to + 0.05);
    assert.ok(inside.length >= 2, `porte [${from},${to}] manquante côté droit`);
  }
});

test('fonctions tolérantes aux couches absentes ou partielles', () => {
  const calls = [
    (p) => paintSide('right', p),
    (p) => paintSide('left', p),
    (p) => paintNose(p),
    (p) => paintTail(p),
    (p) => paintTop(p),
  ];
  for (const fn of calls) {
    assert.doesNotThrow(() => fn());
    assert.doesNotThrow(() => fn({}));
    assert.doesNotThrow(() => fn({ day: null, night: undefined }));
    for (const layer of ['day', 'night', 'shine']) {
      const pen = fakePen();
      assert.doesNotThrow(() => fn({ [layer]: pen }));
      assert.ok(pen.ops.length > 0, `la couche ${layer} doit dessiner quelque chose`);
    }
  }
});

test('dessin strictement déterministe entre deux appels', () => {
  const snapshot = () => {
    const out = {};
    for (const [label, fn] of [
      ['right', (p) => paintSide('right', p)],
      ['left', (p) => paintSide('left', p)],
      ['nose', paintNose],
      ['tail', paintTail],
      ['top', paintTop],
    ]) {
      const pens = { day: fakePen(), night: fakePen(), shine: fakePen() };
      fn(pens);
      out[label] = { day: pens.day.ops, night: pens.night.ops, shine: pens.shine.ops };
    }
    return out;
  };
  assert.deepEqual(snapshot(), snapshot());
});

test('miniature busDrawing et branchement dans tramDrawing', () => {
  withFakeDom(() => {
    assert.equal(busDrawing('Citadis 302'), null);

    const canvas = busDrawing(BUS.name);
    assert.ok(canvas);
    assert.equal(canvas.className, 'drawing');
    assert.equal(canvas.getAttribute('role'), 'img');
    assert.equal(canvas.getAttribute('aria-label'), "Dessin d’un bus Lion's City 12 E");
    assert.equal(canvas.style.width, `${(100 * 12.2) / 43.7}%`);
    assert.ok(canvas.width > 0 && canvas.height > 0);

    // tramDrawing délègue à busDrawing pour le Lion's City 12 E.
    const viaTram = tramDrawing(BUS.name, { color: '#841932' }, 'ribbons');
    assert.ok(viaTram);
    assert.equal(viaTram.getAttribute('aria-label'), "Dessin d’un bus Lion's City 12 E");
    assert.equal(viaTram.style.width, canvas.style.width);
  });
});
