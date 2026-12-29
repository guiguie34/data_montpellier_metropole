// Thème jour/nuit, palettes de la carte et éclaircissement des couleurs de ligne.

const STORAGE_KEY = 'mtp-theme';
const NIGHT_INK = '#07151b';

// Couleurs de référence de nuit pour les lignes de tramway et bustram (clé : couleur officielle).
const NIGHT_TRAMS = {
  '#005ca9': '#4aa3ff',
  '#ef7d00': '#ff9f3d',
  '#c8d400': '#d9e75a',
  '#4b2a0e': '#dca57a',
  '#287431': '#58c882',
  '#841932': '#f0648c',
};

export const PALETTES = {
  night: {
    surface: '#101e2b',
    land: '#0b1722',
    green: '#0f2427',
    water: '#143349',
    minor: '#13222e',
    medium: '#182a37',
    major: '#203542',
    wall: '#0f1e29',
    roof: '#142531',
    rail: '#1c303e',
    label: '#e3edf2',
    roadLabel: '#556d7d',
    placeLabel: '#4f6778',
    waterLabel: '#2d5873',
    bus: '#7890a0',
    ring: '#ffffff',
    edge: '#0b1722',
    stopFill: '#ffffff',
    stopStroke: '#0b1722',
  },
  day: {
    surface: '#ffffff',
    land: '#edf1f3',
    green: '#d9e9d3',
    water: '#bfe0f3',
    minor: '#ffffff',
    medium: '#ffffff',
    major: '#ffffff',
    wall: '#d5dee3',
    roof: '#e4eaee',
    rail: '#cfd8dd',
    label: '#142430',
    roadLabel: '#6b7e8a',
    placeLabel: '#697b87',
    waterLabel: '#6a97b3',
    bus: '#7f929d',
    ring: '#142430',
    edge: '#ffffff',
    stopFill: '#ffffff',
    stopStroke: '#142430',
  },
};

// ---------- Conversion sRGB <-> OKLCH pour éclaircir toute couleur de ligne la nuit ----------

const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linToSrgb = (c) => {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * (x ** (1 / 2.4)) - 0.055;
};

function parseHex(hex) {
  if (typeof hex !== 'string') return null;
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function rgbToOklch(r, g, b) {
  const rl = srgbToLin(r);
  const gl = srgbToLin(g);
  const bl = srgbToLin(b);
  const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
  const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
  const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const b2 = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return [L, Math.hypot(a, b2), Math.atan2(b2, a)];
}

function oklchToLinRgb(L, C, H) {
  const a = C * Math.cos(H);
  const b = C * Math.sin(H);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

const inGamut = ([r, g, b]) => r >= -1e-5 && r <= 1.00001 && g >= -1e-5 && g <= 1.00001 && b >= -1e-5 && b <= 1.00001;

function oklchToHex(L, C, H) {
  let chroma = C;
  if (!inGamut(oklchToLinRgb(L, chroma, H))) {
    let lo = 0;
    let hi = chroma;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinRgb(L, mid, H))) lo = mid;
      else hi = mid;
    }
    chroma = lo;
  }
  const rgb = oklchToLinRgb(L, chroma, H);
  return `#${rgb.map((v) => Math.round(linToSrgb(v) * 255).toString(16).padStart(2, '0')).join('')}`;
}

const nightCache = new Map();

function liftForNight(hex) {
  const key = hex.trim().toLowerCase();
  if (NIGHT_TRAMS[key]) return NIGHT_TRAMS[key];
  if (nightCache.has(key)) return nightCache.get(key);
  const rgb = parseHex(key);
  if (!rgb) return hex;
  const [L, C, H] = rgbToOklch(...rgb);
  const nextL = Math.max(0.75, Math.min(0.89, L < 0.75 ? 0.75 + L * 0.06 : L + 0.04));
  const nextC = C > 0.02 ? Math.min(0.16, Math.max(C, 0.09)) : C;
  const out = oklchToHex(nextL, nextC, H);
  nightCache.set(key, out);
  return out;
}

export function lineColors(line, name = current) {
  const baseColor = line?.color ?? '#7890a0';
  if (name === 'night') {
    return { color: liftForNight(baseColor), textColor: NIGHT_INK };
  }
  return { color: baseColor, textColor: line?.textColor ?? '#ffffff' };
}

// ---------- Gestion de l'ambiance active ----------

function readStored() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'night' || value === 'day' ? value : null;
  } catch {
    return null;
  }
}

function writeStored(value) {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Stockage indisponible (navigation privée ou quota) : on ignore sans erreur.
  }
}

function applyDocument(name) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = name;
  const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
  let meta = metas[0];
  for (let i = 1; i < metas.length; i++) metas[i].remove();
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head?.append(meta);
  }
  meta.removeAttribute('media');
  meta.content = PALETTES[name].surface;
}

const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
const stored = readStored();
let manual = stored !== null;
let current = stored ?? (media?.matches ? 'night' : 'day');
const listeners = new Set();

function setTheme(next) {
  if (next === current) return;
  current = next;
  applyDocument(current);
  for (const fn of listeners) fn(current);
}

function sync() {
  const nextStored = readStored();
  manual = nextStored !== null;
  setTheme(nextStored ?? (media?.matches ? 'night' : 'day'));
}

applyDocument(current);

media?.addEventListener('change', (event) => {
  if (!manual) setTheme(event.matches ? 'night' : 'day');
});
if (typeof addEventListener === 'function') {
  addEventListener('storage', (event) => { if (event.key === STORAGE_KEY) sync(); });
}
if (typeof document !== 'undefined') {
  document.addEventListener('prerenderingchange', sync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
}

export const theme = {
  get name() {
    return current;
  },
  sync,
  toggle() {
    manual = true;
    const next = current === 'night' ? 'day' : 'night';
    writeStored(next);
    setTheme(next);
  },
  onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
