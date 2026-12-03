import { defineDynamic, defineInstructions } from 'eve/instructions';

// The model has no clock: without this, "dimanche 13 décembre" got a past year.
export function todayInstruction(now: Date): string {
  const day = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(now);
  return `Aujourd'hui, nous sommes le ${day} (${iso}, Europe/Paris). Une date sans année désigne la prochaine occurrence à venir.`;
}

// User role: it joins the history only when the day changes, so the system prompt stays cacheable.
export default defineDynamic(() =>
  defineInstructions({ role: 'user', content: todayInstruction(new Date()) }),
);
