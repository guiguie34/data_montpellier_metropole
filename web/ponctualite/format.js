// Logique pure de la vue « Ponctualité » : formats, textes selon le nombre de jours et couleurs.

export const MIN_DAYS_FOR_9_OF_10 = 10;

export const DAY_TYPES = [
  { id: 'week', label: 'Semaine scolaire', group: 'Semaine', period: 'Scolaire' },
  { id: 'week_break', label: 'Semaine de vacances', group: 'Semaine', period: 'Vacances' },
  { id: 'week_summer', label: 'Semaine d’été', group: 'Semaine', period: 'Été' },
  { id: 'saturday', label: 'Samedi hors vacances', group: 'Samedi', period: 'Hors vacances' },
  { id: 'saturday_break', label: 'Samedi de vacances', group: 'Samedi', period: 'Vacances' },
  { id: 'saturday_summer', label: 'Samedi d’été', group: 'Samedi', period: 'Été' },
  { id: 'sunday', label: 'Dimanche hors vacances', group: 'Dimanche', period: 'Hors vacances' },
  { id: 'sunday_break', label: 'Dimanche de vacances', group: 'Dimanche', period: 'Vacances' },
  { id: 'sunday_summer', label: 'Dimanche d’été', group: 'Dimanche', period: 'Été' },
  { id: 'holiday', label: 'Jour férié', group: 'Jour férié', period: '' },
];

export const DAY_TYPE_MAP = Object.fromEntries(DAY_TYPES.map((d) => [d.id, d]));

// Teintes éclaircies sur fond sombre (#0b2a33), indexées par la couleur officielle de /api/network.
const NIGHT_TRAMS = {
  '#005ca9': '#4aa3ff',
  '#ef7d00': '#ff9f3d',
  '#ee7f00': '#ff9f3d',
  '#c8d400': '#d9e75a',
  '#cbd300': '#d9e75a',
  '#4b2a0e': '#dca57a',
  '#287431': '#58c882',
  '#008e5b': '#58c882',
  '#841932': '#f0648c',
  '#e40046': '#f0648c',
};

const dateFmt = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function normalizeSearch(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[-’']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Formate un nombre de minutes depuis minuit en H:MM (gère > 1440 après minuit et < 0). */
export function formatMinute(minute) {
  const total = ((Math.floor(minute) % 1440) + 1440) % 1440;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Heure conseillée : arrondie vers le bas à la minute pour ne pas faire rater un tram en avance, et jamais
 * après l'heure prévue. Un tram souvent en retard peut passer à l'heure demain.
 */
export function recommendedMinute(plannedMinute, earlySeconds) {
  return plannedMinute + Math.min(0, Math.floor(earlySeconds / 60));
}

/** Heure d'un passage, secondes coupées comme sur une horloge. */
export function typicalMinute(plannedMinute, typicalSeconds) {
  return plannedMinute + Math.floor(typicalSeconds / 60);
}

/** Convertit une entrée compacte de /api/punctuality/{station} en objet départ. */
export function parseDeparture(raw, dates = []) {
  const minute = Number(raw[0]);
  const days = Number(raw[1]);
  const terminus = raw[2] ?? null; // rang dans la liste du sens, ou inconnu
  if (raw.length < 8) {
    return { minute, days, terminus, hasStats: false };
  }
  const delays = raw[6].map(Number);
  const obsDates = raw[7].map((idx) => dates[idx] ?? '');
  return {
    minute,
    days,
    terminus,
    hasStats: true,
    typical: Number(raw[3]),
    early: Number(raw[4]),
    late: Number(raw[5]),
    delays,
    dates: obsDates,
  };
}

/** « Sois à l'arrêt à… » ; précise que c'est l'heure prévue quand le tram passe d'habitude plus tard. */
function adviceFor(minute, earlySeconds) {
  const advice = `Sois à l’arrêt à ${formatMinute(recommendedMinute(minute, earlySeconds))}`;
  return earlySeconds >= 60 ? `${advice}, l’heure prévue` : advice;
}

/**
 * Règle d'affichage :
 * - aucun jour : horaire prévu seul, pas de nuage ni d'heure habituelle.
 * - 1 à 9 jours : heure habituelle + nuage + bornes réelles (min/max), jamais « 9 jours sur 10 ».
 * - >= 10 jours : heure habituelle + nuage + « 9 jours sur 10 » (10e et 90e centiles).
 */
export function describeDeparture(dep) {
  const planned = formatMinute(dep.minute);
  if (!dep.hasStats) {
    const text = 'Ce départ n’a pas encore été observé ce type de jour.';
    return {
      planned,
      trueTime: null,
      showCloud: false,
      lead: '',
      rest: text,
      plain: text,
      rangeLowMin: null,
      rangeHighMin: null,
    };
  }

  const trueTime = formatMinute(typicalMinute(dep.minute, dep.typical));

  if (dep.days < MIN_DAYS_FOR_9_OF_10) {
    const minDelay = Math.min(...dep.delays);
    const maxDelay = Math.max(...dep.delays);
    const low = formatMinute(typicalMinute(dep.minute, minDelay));
    const high = formatMinute(dep.minute + Math.ceil(maxDelay / 60));
    const lead = `${adviceFor(dep.minute, minDelay)}.`;
    const rest = dep.days === 1
      ? ` Le seul jour observé, il est passé à ${low}.`
      : ` Sur les ${dep.days} jours observés, il est passé entre ${low} et ${high}.`;
    return {
      planned,
      trueTime,
      showCloud: true,
      lead,
      rest,
      plain: lead + rest,
      rangeLowMin: minDelay / 60,
      rangeHighMin: maxDelay / 60,
    };
  }

  const late = formatMinute(typicalMinute(dep.minute, dep.late));
  const isLate = dep.early >= 60;
  const lead = `${adviceFor(dep.minute, dep.early)}${isLate ? '.' : ''}`;
  const rest = isLate
    ? ` Le plus souvent, il passe entre ${formatMinute(typicalMinute(dep.minute, dep.early))} et ${late} (${dep.days} jours observés).`
    : ` pour l’avoir 9 jours sur 10. Un jour sur dix, il passe après ${late} (${dep.days} jours observés).`;
  return {
    planned,
    trueTime,
    showCloud: true,
    lead,
    rest,
    plain: lead + rest,
    rangeLowMin: dep.early / 60,
    rangeHighMin: dep.late / 60,
  };
}

const MAIN_TERMINUS_SHARE = 0.1;

/** Terminus à écrire sur le bouton d'un sens : ceux d'au moins un départ sur dix. */
export function mainTermini({ termini, departures }) {
  const counts = termini.map((_, i) => departures.filter((d) => d[2] === i).length);
  return termini.filter((_, i) => counts[i] >= departures.length * MAIN_TERMINUS_SHARE);
}

/**
 * Textes des boutons de sens d'une ligne : ses terminus. Sur une boucle, les deux sens ont le même :
 * on écrit alors « Sens A » ou « Sens B », ou à défaut le prochain arrêt.
 */
export function directionLabels(series, nameOf) {
  const ends = series.map((s) => mainTermini(s).map(nameOf).join(' · '));
  return series.map((s, i) => {
    if (s.loop) return `Sens ${s.loop}`;
    const alone = ends[i] && ends.filter((e) => e === ends[i]).length === 1;
    return `Vers ${alone ? ends[i] : nameOf(s.next)}`;
  });
}

export function formatObservedDate(iso) {
  if (!iso) return 'Date inconnue';
  const parsed = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return iso;
  return dateFmt.format(parsed);
}

export function formatDelayTag(seconds) {
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return 'à l’heure';
  return minutes > 0 ? `+${minutes} min` : `−${Math.abs(minutes)} min`;
}

/** Éclaircit au besoin une couleur de /api/network pour qu'elle reste lisible sur #0b2a33. */
export function lineTone(line) {
  const raw = typeof line?.color === 'string' ? line.color.trim().toLowerCase() : '';
  if (NIGHT_TRAMS[raw]) return NIGHT_TRAMS[raw];
  if (!/^#[0-9a-f]{6}$/.test(raw)) return '#a9c2bd';
  const r = parseInt(raw.slice(1, 3), 16);
  const g = parseInt(raw.slice(3, 5), 16);
  const b = parseInt(raw.slice(5, 7), 16);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum >= 0.45) return raw;
  // Mélange doux vers le blanc pour garantir le contraste sur le fond bleu pétrole.
  const mix = (0.55 - lum) / (1 - lum);
  const lift = (v) => Math.round(v + (255 - v) * mix).toString(16).padStart(2, '0');
  return `#${lift(r)}${lift(g)}${lift(b)}`;
}

export function nearestDepartureIndex(departures, targetMinute) {
  if (!departures.length) return -1;
  let best = 0;
  let bestDiff = Math.abs(departures[0].minute - targetMinute);
  for (let i = 1; i < departures.length; i += 1) {
    const diff = Math.abs(departures[i].minute - targetMinute);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  return best;
}

/** Premier départ pas encore passé, à son heure habituelle ; le dernier de la journée s'il n'en reste pas. */
export function nextDepartureIndex(departures, now) {
  const index = departures.findIndex((d) => typicalMinute(d.minute, d.hasStats ? d.typical : 0) >= now);
  return index < 0 ? departures.length - 1 : index;
}

export function chooseDefaultDayType(payload) {
  const types = payload?.types ?? {};
  if (payload?.today && types[payload.today]?.length) return payload.today;
  for (const { id } of DAY_TYPES) {
    if (types[id]?.length) return id;
  }
  return payload?.today ?? DAY_TYPES[0].id;
}
