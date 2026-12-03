import type { GpxPoint } from '../omnitrail/types';
import { ClubError, type LatLon } from './types';

// api.openrouteservice.org was retired on 2026-11-24 (HTTP 410); HeiGIT moved ORS here.
const ORS_ROUND_TRIP_URL =
  'https://api.heigit.org/openrouteservice/v2/directions/foot-hiking/geojson';

interface OrsGeoJson {
  features?: { geometry?: { coordinates?: number[][] } }[];
}

interface RoundTripOptions {
  start: LatLon;
  lengthKm: number;
  seed: number;
  apiKey: string;
  fetchFn?: typeof fetch;
}

// Generate a round-trip loop from a station using the ORS round_trip extension.
export async function generateRoundTrip({
  start,
  lengthKm,
  seed,
  apiKey,
  fetchFn = globalThis.fetch,
}: RoundTripOptions): Promise<GpxPoint[]> {
  // shortcut: single ORS call without retry/backoff, upgrade when 429s show up in production.
  const response = await fetchFn(ORS_ROUND_TRIP_URL, {
    method: 'POST',
    headers: {
      Authorization: apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      coordinates: [[start.lon, start.lat]],
      elevation: true,
      options: { round_trip: { length: lengthKm * 1000, points: 3, seed } },
    }),
  });

  if (!response.ok) {
    throw new ClubError(
      'ORS_HTTP',
      `Le service d'itinéraires a renvoyé une erreur HTTP ${response.status}. Réessayez plus tard.`,
    );
  }

  const data = (await response.json()) as OrsGeoJson;
  const coords = data.features?.[0]?.geometry?.coordinates;
  if (!coords || coords.length === 0) {
    throw new ClubError('ORS_EMPTY', "Le service d'itinéraires n'a renvoyé aucun tracé.");
  }

  return coords.map(([lon, lat, ele]) => ({ lat, lon, ele }));
}
