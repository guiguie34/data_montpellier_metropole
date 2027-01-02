// Dessin du nuage de grains (axe horloge) et de la bande de la journée, avec boucle d'animation à la demande.

import { describeDeparture, formatMinute } from './format.js';

const INK = '#f3f1d6';
const MUTED = '#a9c2bd';
const CLOUD_MIN_M = -5; // un bus passe parfois bien avant l'heure
const CLOUD_SPAN_M = 16; // -5 min à +11 min
const DAY_START_M = 270; // 4 h 30
const DAY_END_M = 1530; // 1 h 30, plus tard si des départs suivent (nuits de vendredi et samedi)
const MIN_STEM_PX = 5;

function setupCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const width = rect.width;
  const height = rect.height;
  if (width <= 0 || height <= 0) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const pw = Math.round(width * dpr);
  const ph = Math.round(height * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.textBaseline = 'middle';
  return { ctx, width, height };
}

export function createRenderer({ cloudCanvas, dayCanvas, isVisible, reducedMotion }) {
  let state = {
    departures: [],
    index: 0,
    color: '#4aa3ff',
    hoverIndex: null,
    pickedIndex: -1, // jour détaillé sous le nuage
  };
  let particles = [];
  let medianX = null;
  let placed = [];
  let rafId = null;
  let lastTime = 0;

  const cloudX = (width, offsetMin) => 16 + ((width - 32) * (offsetMin - CLOUD_MIN_M)) / CLOUD_SPAN_M;
  const dayEnd = () => Math.max(DAY_END_M, (state.departures.at(-1)?.minute ?? 0) + 10);
  const dayX = (width, minute) => 10 + ((width - 20) * (minute - DAY_START_M)) / (dayEnd() - DAY_START_M);

  function computeTargets(dep, width, height) {
    const y0 = Math.round(height * 0.48);
    const radius = width < 450 ? 4.4 : 5.4;
    const targets = [];
    for (let i = 0; i < dep.delays.length; i += 1) {
      const delayMin = dep.delays[i] / 60;
      const clamped = Math.max(CLOUD_MIN_M + 0.3, Math.min(CLOUD_MIN_M + CLOUD_SPAN_M - 0.3, delayMin));
      const px = cloudX(width, clamped);
      for (let step = 0; ; step += 1) {
        const py = y0 + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * (radius * 2 + 0.8);
        const collides = targets.some((o) => Math.hypot(o.x - px, o.y - py) < radius * 2 + 0.6);
        if (step > 9 || !collides) {
          targets.push({
            x: px,
            y: py,
            delaySec: dep.delays[i],
            dateIso: dep.dates[i] ?? '',
            index: i,
          });
          break;
        }
      }
    }
    return { targets, y0, radius };
  }

  function drawCloud(dt) {
    const dep = state.departures[state.index];
    if (!dep || !dep.hasStats) {
      placed = [];
      return false;
    }
    const surface = setupCanvas(cloudCanvas);
    if (!surface) return false;
    const { ctx, width, height } = surface;
    const info = describeDeparture(dep);
    const { targets, y0, radius } = computeTargets(dep, width, height);

    ctx.font = '13px Archivo, sans-serif';
    ctx.textAlign = 'center';
    for (let m = -4; m <= 10; m += 2) {
      const x = cloudX(width, m);
      ctx.strokeStyle = '#f3f1d614';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 14);
      ctx.lineTo(x, y0 * 2 - 18);
      ctx.stroke();
      if (width > 450 || m % 4 === 0 || m === 0) {
        ctx.fillStyle = m === 0 ? INK : MUTED;
        ctx.fillText(formatMinute(dep.minute + m), x, height - 12);
      }
    }

    // Repère « prévu »
    const xPlanned = cloudX(width, 0);
    ctx.strokeStyle = INK;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(xPlanned, 14);
    ctx.lineTo(xPlanned, y0 * 2 - 18);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'right';
    ctx.fillText('prévu', xPlanned - 8, 20);

    // Plage tôt -> tard (centiles 10/90 dès 10 jours, min/max réels de 3 à 9 jours)
    const xLow = cloudX(width, Math.max(CLOUD_MIN_M, info.rangeLowMin));
    const xHigh = cloudX(width, Math.min(CLOUD_MIN_M + CLOUD_SPAN_M, info.rangeHighMin));
    ctx.fillStyle = '#f3f1d612';
    ctx.fillRect(xLow, 22, Math.max(0, xHigh - xLow), y0 * 2 - 48);

    // Grains animés vers leur cible ; l'animation s'arrête dès que tout est posé.
    let stillMoving = false;
    if (particles.length > targets.length) particles.length = targets.length;
    placed = [];

    for (let i = 0; i < targets.length; i += 1) {
      const t = targets[i];
      let p = particles[i];
      if (!p) {
        p = [xPlanned, y0 + (((i * 7) % 5) - 2) * 2];
        particles[i] = p;
      }
      if (reducedMotion) {
        p[0] = t.x;
        p[1] = t.y;
      } else {
        const rate = 3.2 + ((t.index * 37) % 30) / 9;
        const ease = 1 - Math.exp(-rate * dt);
        p[0] += (t.x - p[0]) * ease;
        p[1] += (t.y - p[1]) * ease;
        if (Math.hypot(t.x - p[0], t.y - p[1]) > 0.15) {
          stillMoving = true;
        } else {
          p[0] = t.x;
          p[1] = t.y;
        }
      }
      ctx.fillStyle = state.hoverIndex === i || state.pickedIndex === i ? INK : state.color;
      ctx.beginPath();
      ctx.arc(p[0], p[1], radius, 0, Math.PI * 2);
      ctx.fill();
      placed.push({ x: p[0], y: p[1], delaySec: t.delaySec, dateIso: t.dateIso });
    }

    const targetMedian = cloudX(
      width,
      Math.max(CLOUD_MIN_M + 0.2, Math.min(CLOUD_MIN_M + CLOUD_SPAN_M - 0.2, dep.typical / 60)),
    );
    if (medianX === null || reducedMotion) {
      medianX = targetMedian;
    } else {
      medianX += (targetMedian - medianX) * (1 - Math.exp(-6 * dt));
      if (Math.abs(targetMedian - medianX) > 0.15) {
        stillMoving = true;
      } else {
        medianX = targetMedian;
      }
    }

    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(medianX, 20);
    ctx.lineTo(medianX, y0 * 2 - 24);
    ctx.stroke();

    return stillMoving;
  }

  function drawDay() {
    const surface = setupCanvas(dayCanvas);
    if (!surface || !state.departures.length) return;
    const { ctx, width, height } = surface;
    const yOf = (delayMin) => height - 45 - delayMin * 6;

    ctx.font = '12.5px Archivo, sans-serif';
    ctx.textAlign = 'center';
    ctx.strokeStyle = '#f3f1d655';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, yOf(0));
    ctx.lineTo(width, yOf(0));
    ctx.stroke();

    ctx.fillStyle = MUTED;
    const step = width > 450 ? 2 : 4;
    for (let hour = 6; hour * 60 <= Math.max(24 * 60, dayEnd() - 15); hour += step) {
      ctx.fillText(`${hour % 24} h`, dayX(width, hour * 60), height - 9);
    }

    ctx.lineCap = 'round';
    const baseWidth = Math.max(1.2, Math.min(3, (width / state.departures.length) * 0.42));
    for (let i = 0; i < state.departures.length; i += 1) {
      const dep = state.departures[i];
      const x = dayX(width, dep.minute);
      const selected = i === state.index;
      if (dep.hasStats) {
        const info = describeDeparture(dep);
        ctx.strokeStyle = selected ? INK : state.color;
        ctx.globalAlpha = selected ? 1 : 0.6;
        ctx.lineWidth = selected ? 4 : baseWidth;
        ctx.beginPath();
        // Retards presque identiques : un trait trop court ne se verrait pas.
        const bottom = yOf(Math.max(-2.5, info.rangeLowMin));
        const top = yOf(Math.min(11.5, info.rangeHighMin));
        const pad = Math.max(0, MIN_STEM_PX - (bottom - top)) / 2;
        ctx.moveTo(x, bottom + pad);
        ctx.lineTo(x, top - pad);
        ctx.stroke();
      } else {
        // Départ sans assez de jours : simple repère discret sur la ligne d'horaire prévu.
        ctx.strokeStyle = selected ? INK : MUTED;
        ctx.globalAlpha = selected ? 0.95 : 0.4;
        ctx.lineWidth = selected ? 3 : Math.max(1.2, baseWidth);
        ctx.beginPath();
        ctx.moveTo(x, yOf(-0.35));
        ctx.lineTo(x, yOf(0.35));
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    const current = state.departures[state.index];
    if (current) {
      const x = dayX(width, current.minute);
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.moveTo(x - 6, height - 20);
      ctx.lineTo(x + 6, height - 20);
      ctx.lineTo(x, height - 28);
      ctx.closePath();
      ctx.fill();
    }
  }

  function stop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function step(now) {
    rafId = null;
    if (!isVisible()) return;
    const dt = lastTime ? Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000)) : 0.016;
    lastTime = now;
    const moving = drawCloud(dt);
    drawDay();
    if (moving && !reducedMotion) {
      rafId = requestAnimationFrame(step);
    }
  }

  function requestDraw({ reset = false } = {}) {
    if (reset) {
      particles = [];
      medianX = null;
    }
    if (!isVisible()) {
      stop();
      return;
    }
    if (rafId === null) {
      lastTime = 0;
      rafId = requestAnimationFrame(step);
    }
  }

  function update(next, opts = {}) {
    state = { ...state, ...next };
    requestDraw(opts);
  }

  function hitTest(clientX, clientY, reach) {
    const rect = cloudCanvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best = null;
    let bestDist = reach;
    for (let i = 0; i < placed.length; i += 1) {
      const d = Math.hypot(placed[i].x - x, placed[i].y - y);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best === null ? null : { index: best, point: placed[best], rect };
  }

  function minuteFromDayPointer(clientX) {
    const rect = dayCanvas.getBoundingClientRect();
    if (rect.width <= 20) return DAY_START_M;
    return DAY_START_M + ((clientX - rect.left - 10) / (rect.width - 20)) * (dayEnd() - DAY_START_M);
  }

  return {
    update,
    requestDraw,
    stop,
    hitTest,
    minuteFromDayPointer,
  };
}
