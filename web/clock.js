// Heure de service à Montpellier, commune aux vues en relief et élastique.
export const DAY_START = 5;
export const DAY_END = 24.5;

const paris = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
});

/** Minutes depuis minuit du jour de service : 1 h 50 du matin appartient encore à la veille, et vaut 1550. */
export function serviceMinute(milliseconds) {
  const part = Object.fromEntries(
    paris.formatToParts(milliseconds).map((p) => [p.type, Number(p.value)]),
  );
  return (part.hour < DAY_START ? part.hour + 24 : part.hour) * 60 + part.minute + part.second / 60;
}

/** Heure de service pour les vues d'affluence, arrêtée à la fin de l'enquête de fréquentation. */
export const serviceHour = (milliseconds) => Math.min(serviceMinute(milliseconds) / 60, DAY_END);

export function clockText(hour) {
  const minutes = Math.floor(hour * 60 + 1e-6);
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
