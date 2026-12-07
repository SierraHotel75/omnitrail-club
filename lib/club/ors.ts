import type { GpxPoint } from '../omnitrail/types';
import { ClubError, type LatLon } from './types';

// api.openrouteservice.org was retired on 2026-11-24 (HTTP 410); HeiGIT moved ORS here.
const ORS_ROUND_TRIP_URL =
  'https://api.heigit.org/openrouteservice/v2/directions/foot-hiking/geojson';

// ORS waytype codes: 4 Path, 5 Track, 7 Footway are the marked, open trails.
const TRAIL_WAYTYPES = new Set([4, 5, 7]);

interface OrsWaytypeSummary {
  value: number;
  distance: number;
  amount: number;
}

interface OrsGeoJson {
  features?: {
    geometry?: { coordinates?: number[][] };
    properties?: {
      extras?: {
        waytype?: { summary?: OrsWaytypeSummary[] };
      };
    };
  }[];
}

interface RoundTripOptions {
  start: LatLon;
  lengthKm: number;
  seed: number;
  apiKey: string;
  fetchFn?: typeof fetch;
}

export type RoundTrip = {
  points: GpxPoint[];
  // 0..1, fraction of the route on paths, tracks and footways.
  trailShare: number;
};

// Fraction of the waytype summary distance on trails; 0 when ORS sends no extras.
function trailShareFromSummary(summary: OrsWaytypeSummary[] | undefined): number {
  if (!summary || summary.length === 0) return 0;
  const totalM = summary.reduce((sum, item) => sum + item.distance, 0);
  if (totalM <= 0) return 0;
  const trailM = summary
    .filter((item) => TRAIL_WAYTYPES.has(item.value))
    .reduce((sum, item) => sum + item.distance, 0);
  return Math.min(1, Math.max(0, trailM / totalM));
}

// Generate a round-trip loop from a station using the ORS round_trip extension.
export async function generateRoundTrip({
  start,
  lengthKm,
  seed,
  apiKey,
  fetchFn = globalThis.fetch,
}: RoundTripOptions): Promise<RoundTrip> {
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
      extra_info: ['waytype'],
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
  const feature = data.features?.[0];
  const coords = feature?.geometry?.coordinates;
  if (!coords || coords.length === 0) {
    throw new ClubError('ORS_EMPTY', "Le service d'itinéraires n'a renvoyé aucun tracé.");
  }

  return {
    points: coords.map(([lon, lat, ele]) => ({ lat, lon, ele })),
    trailShare: trailShareFromSummary(feature?.properties?.extras?.waytype?.summary),
  };
}
