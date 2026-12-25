// Heure de service à Montpellier, commune aux vues en relief et élastique.
export const DAY_START = 5;
export const DAY_END = 24.5;

const paris = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
});

/** Heure de service : après minuit, on est encore dans la journée précédente. */
export function serviceHour(milliseconds) {
  const part = Object.fromEntries(
    paris.formatToParts(milliseconds).map((p) => [p.type, Number(p.value)]),
  );
  const hour = part.hour + part.minute / 60 + part.second / 3600;
  return Math.min(hour < DAY_START ? hour + 24 : hour, DAY_END);
}

export function clockText(hour) {
  const minutes = Math.floor(hour * 60 + 1e-6);
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
