import { ClubError } from './types';

export type CheckKind = 'transit' | 'weather' | 'feedback';

export type CheckTime = {
  check: CheckKind;
  at: string; // YYYY-MM-DDTHH:mm, Europe/Paris wall clock
};

const MS_PER_MINUTE = 60_000;
const J1_HOUR = 18;
const TRANSIT_LEAD_MINUTES = 2 * 60;
const FEEDBACK_AFTER_MINUTES = 2 * 60;

const parisFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const pad = (value: number) => String(value).padStart(2, '0');

// Parse a Europe/Paris wall-clock date as if it were UTC, so arithmetic keeps
// wall-clock values without applying the host timezone or DST shifts.
function parseWallClock(date: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(date);
  if (!match) {
    throw new ClubError('DATE_INVALID', "La date fournie n'est pas au format attendu.");
  }
  return Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
}

function formatWallClock(ms: number): string {
  const date = new Date(ms);
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
  );
}

// Current Europe/Paris wall-clock value, comparable as a string with schedule times.
function parisNow(now: Date): string {
  const parts: Record<string, string> = {};
  for (const part of parisFormatter.formatToParts(now)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// Four checks per outing: J-1 18:00 transit and weather, J0 -2 h transit,
// and feedback at J0 + slowest group duration + 2 h. Times already in the past
// are dropped so a late publication does not schedule immediate catch-up runs.
export function checkTimes(date: string, slowestHours: number, now: Date): CheckTime[] {
  const start = parseWallClock(date);
  const startDate = new Date(start);
  const dayBefore18 = Date.UTC(
    startDate.getUTCFullYear(),
    startDate.getUTCMonth(),
    startDate.getUTCDate() - 1,
    J1_HOUR,
    0,
  );
  const slowestMinutes = Math.round(slowestHours * 60);

  const candidates: CheckTime[] = [
    { check: 'transit', at: formatWallClock(dayBefore18) },
    { check: 'weather', at: formatWallClock(dayBefore18) },
    { check: 'transit', at: formatWallClock(start - TRANSIT_LEAD_MINUTES * MS_PER_MINUTE) },
    {
      check: 'feedback',
      at: formatWallClock(
        start +
          (slowestMinutes + FEEDBACK_AFTER_MINUTES) * MS_PER_MINUTE,
      ),
    },
  ];

  const nowKey = parisNow(now);
  return candidates.filter((candidate) => candidate.at > nowKey);
}
