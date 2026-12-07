import { exportGpx } from '../omnitrail/gpxExporter';
import { fetchPOIsAround } from '../omnitrail/osmClient';
import { analyzeTrack, defaultRunnerProfile } from '../omnitrail/trackAnalyzer';
import type { AidStation, GpxPoint } from '../omnitrail/types';
import { fetchWeather } from '../omnitrail/weatherClient';
import { generateRoundTrip } from './ors';
import { LOOP_OF, groupDurationHours } from './pace';
import { computeSupplies } from './supplies';
import { ClubError, type GroupId, type LatLon, type LoopId } from './types';
import {
  betterCandidate,
  isValidLoop,
  longestDryKm,
  type LoopCandidate,
  waterPointsAlong,
} from './water';

export type LoopPlan = {
  loop: LoopId;
  targetKm: number;
  actualKm: number;
  elevationGainM: number;
  trailShare?: number; // 0..1; absent on plans stored before trail scoring
  waterPoints: { name: string; kmFromStart: number }[];
  longestDryKm: number;
  gpx: string;
  seed: number;
};

export type GroupPace = {
  group: GroupId;
  loop: LoopId;
  durationHours: number;
  finishTime: string; // Europe/Paris wall clock, "HH:mm"
  supplies: ReturnType<typeof computeSupplies>;
};

export type CustomGpx = {
  // Raw file kept for the GPX download link.
  content: string;
  points: GpxPoint[];
};

export type OutingPlan = {
  id: string;
  station: { id: string; name: string } & LatLon;
  date: string;
  maxTempC: number | null;
  weatherNote: string | null;
  waterDataUnavailable?: boolean;
  loops: LoopPlan[];
  groups: GroupPace[];
};

export type PlannerDeps = {
  generateRoundTrip: typeof generateRoundTrip;
  fetchPOIsAround: typeof fetchPOIsAround;
  fetchWeather: typeof fetchWeather;
  now: () => Date;
  orsApiKey: string;
};

const LOOP_ORDER: LoopId[] = ['discovery', 'main'];
const LOOP_GROUPS: Record<LoopId, GroupId[]> = {
  discovery: ['discovery'],
  main: ['easy', 'intermediate', 'fast'],
};
const LOOP_LABEL_FR: Record<LoopId, string> = {
  discovery: 'découverte',
  main: 'principale',
};
const SEEDS = [1, 2, 3, 4, 5, 6];
const MIN_DISTANCE_KM = 3;
const MAX_DISTANCE_KM = 60;
const WATER_RADIUS_M = 200;
// 14, not 16: omnitrail fetchWeather silently switches to last-year archive data beyond 14 days.
export const WEATHER_HORIZON_DAYS = 14;
const MS_PER_DAY = 24 * 3600 * 1000;
const MS_PER_MINUTE = 60 * 1000;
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

// "HH:mm" wall clock from a start wall-clock ms plus a duration in hours.
function finishTime(startMs: number, durationHours: number): string {
  const finish = new Date(startMs + Math.round(durationHours * 60) * MS_PER_MINUTE);
  const hours = String(finish.getUTCHours()).padStart(2, '0');
  const minutes = String(finish.getUTCMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

async function planLoop(
  loop: LoopId,
  targetKm: number,
  station: { id: string; name: string } & LatLon,
  stations: AidStation[],
  deps: PlannerDeps,
): Promise<LoopPlan> {
  let best:
    | (LoopCandidate & {
        seed: number;
        points: GpxPoint[];
        water: { name: string; kmFromStart: number }[];
      })
    | undefined;

  // Seeds run sequentially because ORS rate-limits bursts of calls.
  for (const seed of SEEDS) {
    let points: GpxPoint[];
    let stats: ReturnType<typeof analyzeTrack>;
    let trailShare: number;
    try {
      const roundTrip = await deps.generateRoundTrip({
        start: { lat: station.lat, lon: station.lon },
        lengthKm: targetKm,
        seed,
        apiKey: deps.orsApiKey,
      });
      points = roundTrip.points;
      trailShare = roundTrip.trailShare;
      stats = analyzeTrack(points, defaultRunnerProfile);
    } catch {
      // Any failure (ClubError, network TypeError) drops the candidate.
      continue;
    }

    const actualKm = stats.totalDistanceMeters / 1000;
    if (!isValidLoop(points, targetKm, actualKm)) continue;

    const water = waterPointsAlong(points, stations, WATER_RADIUS_M);
    const dryKm = longestDryKm(
      actualKm,
      water.map((point) => point.kmFromStart),
    );
    const candidate: LoopCandidate = {
      targetKm,
      actualKm,
      elevationGainM: stats.totalElevationGain,
      trailShare,
      dryKm,
    };

    if (!best || betterCandidate(candidate, best)) {
      best = {
        ...candidate,
        seed,
        points,
        water: water.map((point) => ({
          name: point.station.name,
          kmFromStart: point.kmFromStart,
        })),
      };
    }
  }

  if (!best) {
    throw new ClubError(
      'NO_ROUTE',
      `Aucun itinéraire valide n'a pu être généré pour la boucle ${loop} (${LOOP_LABEL_FR[loop]}).`,
    );
  }

  return {
    loop,
    targetKm,
    actualKm: best.actualKm,
    elevationGainM: best.elevationGainM,
    trailShare: best.trailShare,
    waterPoints: best.water,
    longestDryKm: best.dryKm,
    gpx: exportGpx(best.points, `${station.name} - ${loop}`),
    seed: best.seed,
  };
}

// The organizer's own track is used exactly as sent: no ORS call, no distance
// reshaping, and no trail share (the file does not carry ORS way types).
function planCustomLoop(customGpx: CustomGpx, stations: AidStation[]): LoopPlan {
  const stats = analyzeTrack(customGpx.points, defaultRunnerProfile);
  const actualKm = stats.totalDistanceMeters / 1000;
  if (actualKm <= 0) {
    throw new ClubError('GPX_INVALID', "Le fichier GPX fourni ne contient pas de trace exploitable.");
  }

  const water = waterPointsAlong(customGpx.points, stations, WATER_RADIUS_M);
  return {
    loop: 'main',
    targetKm: actualKm,
    actualKm,
    elevationGainM: stats.totalElevationGain,
    waterPoints: water.map((point) => ({
      name: point.station.name,
      kmFromStart: point.kmFromStart,
    })),
    longestDryKm: longestDryKm(
      actualKm,
      water.map((point) => point.kmFromStart),
    ),
    gpx: customGpx.content,
    seed: 0,
  };
}

export async function planOuting(
  input: {
    station: { id: string; name: string } & LatLon;
    date: string;
    loopsKm: Partial<Record<LoopId, number>>;
    // When set, this track replaces the generated main loop.
    customGpx?: CustomGpx;
  },
  deps: PlannerDeps,
): Promise<OutingPlan> {
  const startMs = parseLocalStart(input.date);
  const nowMs = parisWallClockMs(deps.now());
  if (startMs < nowMs) {
    throw new ClubError('DATE_PAST', 'La date choisie est déjà passée.');
  }

  const customGpx = input.customGpx;
  // A custom GPX always provides the main loop, even without loopsKm.main.
  const loops = LOOP_ORDER.filter(
    (loop) =>
      (loop === 'main' && customGpx !== undefined) || input.loopsKm[loop] !== undefined,
  );

  for (const loop of loops) {
    if (loop === 'main' && customGpx) continue;
    const distance = input.loopsKm[loop] as number;
    if (distance < MIN_DISTANCE_KM || distance > MAX_DISTANCE_KM) {
      throw new ClubError(
        'DISTANCE_RANGE',
        `La distance de la boucle ${LOOP_LABEL_FR[loop]} doit être comprise entre 3 et 60 km.`,
      );
    }
  }

  const customKm = customGpx
    ? analyzeTrack(customGpx.points, defaultRunnerProfile).totalDistanceMeters / 1000
    : undefined;
  if (customGpx && (!customKm || customKm <= 0)) {
    throw new ClubError('GPX_INVALID', "Le fichier GPX fourni ne contient pas de trace exploitable.");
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

  // One Overpass query per outing: consecutive per-candidate queries were
  // rate-limited and silently returned 0 water points for later loops.
  let waterStations: AidStation[] = [];
  let waterDataUnavailable = false;
  if (loops.length > 0) {
    const longestLoopKm = Math.max(
      ...loops.map((loop) =>
        loop === 'main' && customKm !== undefined
          ? customKm
          : (input.loopsKm[loop] as number),
      ),
    );
    try {
      waterStations = await deps.fetchPOIsAround(
        { lat: input.station.lat, lon: input.station.lon },
        (longestLoopKm * 1000) / 2 + 1000,
      );
    } catch {
      waterStations = [];
      waterDataUnavailable = true;
    }
  }

  const loopPlans: LoopPlan[] = [];
  for (const loop of loops) {
    if (loop === 'main' && customGpx) {
      loopPlans.push(planCustomLoop(customGpx, waterStations));
    } else {
      loopPlans.push(
        await planLoop(loop, input.loopsKm[loop] as number, input.station, waterStations, deps),
      );
    }
  }

  const groups: GroupPace[] = [];
  for (const loopPlan of loopPlans) {
    for (const group of LOOP_GROUPS[loopPlan.loop]) {
      const durationHours = groupDurationHours(
        group,
        loopPlan.actualKm,
        loopPlan.elevationGainM,
      );
      groups.push({
        group,
        loop: LOOP_OF[group],
        durationHours,
        finishTime: finishTime(startMs, durationHours),
        supplies: computeSupplies({
          estimatedTimeHours: durationHours,
          totalKm: loopPlan.actualKm,
          dryKm: loopPlan.longestDryKm,
          maxTempC,
        }),
      });
    }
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
    waterDataUnavailable,
    loops: loopPlans,
    groups,
  };
}
