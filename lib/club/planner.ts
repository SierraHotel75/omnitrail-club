import { exportGpx } from '../omnitrail/gpxExporter';
import { fetchPOIs } from '../omnitrail/osmClient';
import { analyzeTrack, defaultRunnerProfile } from '../omnitrail/trackAnalyzer';
import type { AidStation, GpxPoint } from '../omnitrail/types';
import { fetchWeather } from '../omnitrail/weatherClient';
import { generateRoundTrip } from './ors';
import { computeSupplies } from './supplies';
import { ClubError, type GroupId, type LatLon } from './types';
import { isValidLoop, longestDryKm, scoreCandidate, waterPointsAlong } from './water';

export type GroupPlan = {
  group: GroupId;
  targetKm: number;
  actualKm: number;
  elevationGainM: number;
  estimatedTimeHours: number;
  waterPoints: { name: string; kmFromStart: number }[];
  longestDryKm: number;
  supplies: ReturnType<typeof computeSupplies>;
  gpx: string;
  seed: number;
};

export type OutingPlan = {
  id: string;
  station: { id: string; name: string } & LatLon;
  date: string;
  maxTempC: number | null;
  weatherNote: string | null;
  groups: GroupPlan[];
};

export type PlannerDeps = {
  generateRoundTrip: typeof generateRoundTrip;
  fetchPOIs: typeof fetchPOIs;
  fetchWeather: typeof fetchWeather;
  now: () => Date;
  orsApiKey: string;
};

const GROUP_ORDER: GroupId[] = ['easy', 'intermediate', 'fast'];
const GROUP_SPEED_KMH: Record<GroupId, number> = { easy: 8, intermediate: 10, fast: 12 };
const GROUP_LABEL_FR: Record<GroupId, string> = {
  easy: 'facile',
  intermediate: 'intermédiaire',
  fast: 'rapide',
};
const SEEDS = [1, 2, 3];
const MIN_DISTANCE_KM = 3;
const MAX_DISTANCE_KM = 60;
const WATER_RADIUS_M = 200;
// 14, not 16: omnitrail fetchWeather silently switches to last-year archive data beyond 14 days.
export const WEATHER_HORIZON_DAYS = 14;
const MS_PER_DAY = 24 * 3600 * 1000;
const WEATHER_UNAVAILABLE_NOTE =
  'Prévisions météo indisponibles : température maximale inconnue.';

const parisFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

// Wall-clock instant (as UTC ms) of a Date seen from Europe/Paris.
export function parisWallClockMs(date: Date): number {
  const parts: Record<string, string> = {};
  for (const part of parisFormatter.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  return Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
}

// Parse a Europe/Paris local ISO start ("2026-12-05T09:00") as a wall-clock UTC ms.
export function parseLocalStart(date: string): number {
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

async function planGroup(
  group: GroupId,
  targetKm: number,
  station: { id: string; name: string } & LatLon,
  deps: PlannerDeps,
  maxTempC: number | null,
): Promise<GroupPlan> {
  let best:
    | {
        seed: number;
        points: GpxPoint[];
        actualKm: number;
        elevationGainM: number;
        estimatedTimeHours: number;
        water: { name: string; kmFromStart: number }[];
        dryKm: number;
        score: number;
      }
    | undefined;

  // Seeds run sequentially because ORS rate-limits bursts of calls.
  for (const seed of SEEDS) {
    let points: GpxPoint[];
    let stats: ReturnType<typeof analyzeTrack>;
    try {
      points = await deps.generateRoundTrip({
        start: { lat: station.lat, lon: station.lon },
        lengthKm: targetKm,
        seed,
        apiKey: deps.orsApiKey,
      });
      stats = analyzeTrack(points, {
        ...defaultRunnerProfile,
        referenceSpeedKmh: GROUP_SPEED_KMH[group],
      });
    } catch {
      // Any failure (ClubError, network TypeError) drops the candidate.
      continue;
    }

    const actualKm = stats.totalDistanceMeters / 1000;
    if (!isValidLoop(points, targetKm, actualKm)) continue;

    let stations: AidStation[] = [];
    try {
      stations = await deps.fetchPOIs(points, WATER_RADIUS_M);
    } catch {
      stations = [];
    }

    const water = waterPointsAlong(points, stations);
    const dryKm = longestDryKm(
      actualKm,
      water.map((point) => point.kmFromStart),
    );
    const score = scoreCandidate(targetKm, actualKm, dryKm);

    if (!best || score < best.score) {
      best = {
        seed,
        points,
        actualKm,
        elevationGainM: stats.totalElevationGain,
        estimatedTimeHours: stats.estimatedTimeHours,
        water: water.map((point) => ({
          name: point.station.name,
          kmFromStart: point.kmFromStart,
        })),
        dryKm,
        score,
      };
    }
  }

  if (!best) {
    throw new ClubError(
      'NO_ROUTE',
      `Aucun itinéraire valide n'a pu être généré pour le groupe ${group} (${GROUP_LABEL_FR[group]}).`,
    );
  }

  return {
    group,
    targetKm,
    actualKm: best.actualKm,
    elevationGainM: best.elevationGainM,
    estimatedTimeHours: best.estimatedTimeHours,
    waterPoints: best.water,
    longestDryKm: best.dryKm,
    supplies: computeSupplies({
      estimatedTimeHours: best.estimatedTimeHours,
      totalKm: best.actualKm,
      dryKm: best.dryKm,
      maxTempC,
    }),
    gpx: exportGpx(best.points, `${station.name} - ${group}`),
    seed: best.seed,
  };
}

export async function planOuting(
  input: {
    station: { id: string; name: string } & LatLon;
    date: string;
    distancesKm: Partial<Record<GroupId, number>>;
  },
  deps: PlannerDeps,
): Promise<OutingPlan> {
  const startMs = parseLocalStart(input.date);
  const nowMs = parisWallClockMs(deps.now());
  if (startMs < nowMs) {
    throw new ClubError('DATE_PAST', 'La date choisie est déjà passée.');
  }

  const groups = GROUP_ORDER.filter((group) => input.distancesKm[group] !== undefined);
  for (const group of groups) {
    const distance = input.distancesKm[group] as number;
    if (distance < MIN_DISTANCE_KM || distance > MAX_DISTANCE_KM) {
      throw new ClubError(
        'DISTANCE_RANGE',
        `La distance du groupe ${group} doit être comprise entre 3 et 60 km.`,
      );
    }
  }

  let maxTempC: number | null = null;
  let weatherNote: string | null = null;
  const horizonDays = Math.floor(startMs / MS_PER_DAY) - Math.floor(nowMs / MS_PER_DAY);
  if (horizonDays > WEATHER_HORIZON_DAYS) {
    weatherNote = WEATHER_UNAVAILABLE_NOTE;
  } else {
    try {
      const hourly = await deps.fetchWeather(
        input.station.lat,
        input.station.lon,
        new Date(startMs),
        1, // outing day only, not the 3-day default
      );
      if (hourly.length === 0) {
        weatherNote = WEATHER_UNAVAILABLE_NOTE;
      } else {
        maxTempC = Math.max(...hourly.map((hour) => hour.temperatureC));
      }
    } catch {
      weatherNote = WEATHER_UNAVAILABLE_NOTE;
    }
  }

  const plans: GroupPlan[] = [];
  for (const group of groups) {
    plans.push(
      await planGroup(group, input.distancesKm[group] as number, input.station, deps, maxTempC),
    );
  }

  return {
    id: crypto.randomUUID(),
    station: {
      id: input.station.id,
      name: input.station.name,
      lat: input.station.lat,
      lon: input.station.lon,
    },
    date: input.date,
    maxTempC,
    weatherNote,
    groups: plans,
  };
}
