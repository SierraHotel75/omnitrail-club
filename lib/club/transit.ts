import { ClubError } from './types';

const NAVITIA_BASE = 'https://api.sncf.com/v1/coverage/sncf';

export type StationCandidate = { id: string; name: string; lat: number; lon: number };

export type JourneyCheck = {
  status: 'ok' | 'disrupted' | 'no_journey';
  departure?: string;
  arrival?: string;
  disruptions: string[];
};

interface NavitiaPlace {
  id?: string;
  name?: string;
  stop_area?: {
    id?: string;
    name?: string;
    coord?: { lat?: string; lon?: string };
  };
}

interface NavitiaMessage {
  text?: string;
}

interface NavitiaDisruption {
  messages?: NavitiaMessage[];
}

interface NavitiaJourney {
  status?: string;
  departure_date_time?: string;
  arrival_date_time?: string;
  disruptions?: NavitiaDisruption[];
}

interface NavitiaPlacesResponse {
  places?: NavitiaPlace[];
}

interface NavitiaJourneysResponse {
  journeys?: NavitiaJourney[];
  disruptions?: NavitiaDisruption[];
}

function authHeader(apiKey: string): string {
  return `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}`;
}

async function getNavitia<T>(url: string, apiKey: string, fetchFn: typeof fetch): Promise<T> {
  const response = await fetchFn(url, { headers: { Authorization: authHeader(apiKey) } });
  if (!response.ok) {
    throw new ClubError(
      'SNCF_HTTP',
      `Le service SNCF a renvoyé une erreur HTTP ${response.status}. Réessayez plus tard.`,
    );
  }
  return (await response.json()) as T;
}

// "2026-12-13T07:30" (Europe/Paris wall clock) -> "20261213T073000".
export function toNavitiaDateTime(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(date);
  if (!match) {
    throw new ClubError('DATE_INVALID', "La date fournie n'est pas au format attendu.");
  }
  return `${match[1]}${match[2]}${match[3]}T${match[4]}${match[5]}00`;
}

// "20261213T073000" -> "2026-12-13T07:30" (local ISO, no timezone suffix).
function fromNavitiaDateTime(value: string | undefined): string | undefined {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/.exec(value ?? '');
  if (!match) return undefined;
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}`;
}

function messageTexts(disruptions: NavitiaDisruption[] | undefined): string[] {
  const texts: string[] = [];
  for (const disruption of disruptions ?? []) {
    for (const message of disruption.messages ?? []) {
      if (message.text) texts.push(message.text);
    }
  }
  return texts;
}

// Search stop areas by name; returns every candidate so the user can disambiguate.
export async function findStations(
  query: string,
  opts: { apiKey: string; fetchFn?: typeof fetch },
): Promise<StationCandidate[]> {
  const { apiKey, fetchFn = globalThis.fetch } = opts;
  const url = `${NAVITIA_BASE}/places?q=${encodeURIComponent(query)}&type[]=stop_area`;

  const data = await getNavitia<NavitiaPlacesResponse>(url, apiKey, fetchFn);

  const stations: StationCandidate[] = [];
  for (const place of data.places ?? []) {
    const area = place.stop_area;
    if (!area?.id || !area.name || !area.coord?.lat || !area.coord?.lon) continue;
    stations.push({
      id: area.id,
      name: area.name,
      lat: Number(area.coord.lat),
      lon: Number(area.coord.lon),
    });
    if (stations.length === 5) break;
  }
  return stations;
}

// Check that a train actually runs from one station to another, arriving by a local time.
export async function checkJourney(opts: {
  fromId: string;
  toId: string;
  arriveBy: string;
  apiKey: string;
  fetchFn?: typeof fetch;
}): Promise<JourneyCheck> {
  const { fromId, toId, arriveBy, apiKey, fetchFn = globalThis.fetch } = opts;
  const url =
    `${NAVITIA_BASE}/journeys?from=${encodeURIComponent(fromId)}` +
    `&to=${encodeURIComponent(toId)}` +
    `&datetime=${toNavitiaDateTime(arriveBy)}` +
    '&datetime_represents=arrival';

  const data = await getNavitia<NavitiaJourneysResponse>(url, apiKey, fetchFn);

  const journey = data.journeys?.[0];
  const disruptions = [
    ...messageTexts(data.disruptions),
    ...messageTexts(journey?.disruptions),
  ];
  if (journey?.status) disruptions.push(journey.status);

  const base = {
    departure: fromNavitiaDateTime(journey?.departure_date_time),
    arrival: fromNavitiaDateTime(journey?.arrival_date_time),
    disruptions,
  };

  if (!journey) return { status: 'no_journey', ...base };
  return { status: disruptions.length > 0 ? 'disrupted' : 'ok', ...base };
}
