import { ClubError } from './types';

export type StationCandidate = { id: string; name: string; lat: number; lon: number };

export type JourneyCheck = {
  status: 'ok' | 'disrupted' | 'no_journey';
  departure?: string;
  arrival?: string;
  disruptions: string[];
};

export type TransitIndex = {
  generatedAt: string;
  origins: string[];
  dateRange: { from: string; to: string };
  stations: StationCandidate[];
  // serviceId -> active dates (YYYYMMDD)
  services: Record<string, string[]>;
  // destination stationId -> [serviceId, departure from origin, arrival] as HH:MM
  arrivals: Record<string, [string, string, string][]>;
};

const WINDOW_MINUTES = 3 * 60;

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Accent/case-insensitive substring search; exact name first, top 5.
export function findStations(query: string, index: TransitIndex): StationCandidate[] {
  const needle = normalize(query);
  if (!needle) return [];

  const matches = index.stations.filter((station) => normalize(station.name).includes(needle));
  const exact = matches.filter((station) => normalize(station.name) === needle);
  const others = matches.filter((station) => normalize(station.name) !== needle);

  return [...exact, ...others].slice(0, 5);
}

function minutesOfDay(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function formatHour(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours} h ${String(rest).padStart(2, '0')}`;
}

function shiftDate(dateKey: string, days: number): string {
  const year = Number(dateKey.slice(0, 4));
  const month = Number(dateKey.slice(4, 6));
  const day = Number(dateKey.slice(6, 8));
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${shifted.getUTCFullYear()}${pad(shifted.getUTCMonth() + 1)}${pad(shifted.getUTCDate())}`;
}

function isActive(index: TransitIndex, serviceId: string, dateKey: string): boolean {
  return index.services[serviceId]?.includes(dateKey) ?? false;
}

type Train = { departure: string; arrival: string };

// Count trains arriving in [start, end] (minutes of day) on a given date.
function countTrains(
  index: TransitIndex,
  entries: [string, string, string][],
  dateKey: string,
  start: number,
  end: number,
): number {
  let count = 0;
  for (const [serviceId, , arrival] of entries) {
    const minutes = minutesOfDay(arrival);
    if (minutes >= start && minutes <= end && isActive(index, serviceId, dateKey)) count += 1;
  }
  return count;
}

// Check that a direct train reaches the station before arriveBy (local time).
// "Disrupted" means fewer than half the usual trains in the 3 h window.
export function checkJourney(opts: {
  toId: string;
  arriveBy: string;
  index: TransitIndex;
}): JourneyCheck {
  const { toId, arriveBy, index } = opts;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(arriveBy);
  if (!match) {
    throw new ClubError('DATE_INVALID', "La date fournie n'est pas au format attendu.");
  }

  const dateKey = `${match[1]}${match[2]}${match[3]}`;
  if (dateKey < index.dateRange.from || dateKey > index.dateRange.to) {
    throw new ClubError(
      'TRANSIT_WINDOW',
      "Les horaires ne sont pas encore publiés pour cette date.",
    );
  }

  const arriveMinutes = Number(match[4]) * 60 + Number(match[5]);
  const windowStart = Math.max(0, arriveMinutes - WINDOW_MINUTES);

  const trains: Train[] = [];
  for (const [serviceId, departure, arrival] of index.arrivals[toId] ?? []) {
    if (!isActive(index, serviceId, dateKey)) continue;
    if (minutesOfDay(arrival) > arriveMinutes) continue;
    trains.push({ departure, arrival });
  }

  if (trains.length === 0) return { status: 'no_journey', disruptions: [] };

  const best = trains.reduce((latest, train) =>
    train.arrival > latest.arrival ? train : latest,
  );
  const iso = `${match[1]}-${match[2]}-${match[3]}`;
  const times = {
    departure: `${iso}T${best.departure}`,
    arrival: `${iso}T${best.arrival}`,
  };

  const entries = index.arrivals[toId] ?? [];
  const dateCount = countTrains(index, entries, dateKey, windowStart, arriveMinutes);

  let baseline = 0;
  for (const days of [-7, 7]) {
    const other = shiftDate(dateKey, days);
    if (other < index.dateRange.from || other > index.dateRange.to) continue;
    baseline = Math.max(baseline, countTrains(index, entries, other, windowStart, arriveMinutes));
  }

  if (baseline > 0 && dateCount < baseline / 2) {
    const message =
      `Travaux probables : ${dateCount} train(s) au lieu de ${baseline} habituellement ` +
      `entre ${formatHour(windowStart)} et ${formatHour(arriveMinutes)}.`;
    return { status: 'disrupted', ...times, disruptions: [message] };
  }

  return { status: 'ok', ...times, disruptions: [] };
}
