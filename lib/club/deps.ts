import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fetchPOIsAround } from '../omnitrail/osmClient';
import { fetchWeather } from '../omnitrail/weatherClient';
import { generateRoundTrip } from './ors';
import type { PlannerDeps } from './planner';
import { fetchStationDisruptions } from './prim';
import { readStoreDocument, TRANSIT_INDEX_BLOB_PATH } from './store';
import type { WeatherDeps } from './weather';
import {
  checkJourney,
  findStations,
  nearestStation,
  returnTrains,
  type JourneyCheck,
  type NearestStation,
  type ReturnTrain,
  type StationCandidate,
  type TransitIndex,
} from './transit';
import { ClubError, type LatLon } from './types';

export type TransitDeps = {
  findStations: (query: string) => Promise<StationCandidate[]>;
  checkJourney: (input: { stationId: string; arriveBy: string }) => Promise<JourneyCheck>;
  returnTrains?: (input: {
    fromId: string;
    after: string;
    limit?: number;
  }) => Promise<ReturnTrain[]>;
  nearestStation: (point: LatLon) => Promise<NearestStation | null>;
};

export type PacersDeps = {
  fetchPacerSheet: () => string;
};

export type ClubDeps = {
  planner: PlannerDeps;
  transit: TransitDeps;
  weather: WeatherDeps;
  pacers: PacersDeps;
};

// Read at call time so a missing key fails the tool with a clear message,
// not the module import (the agent still starts and can explain the problem).
function requireEnv(name: string, message: string): string {
  const value = process.env[name];
  if (!value) throw new ClubError('MISSING_ENV', message);
  return value;
}

let cachedIndex: { path: string; index: TransitIndex } | null = null;

// Load the generated GTFS index once; a missing file fails the tool at call time.
// Serverless deployments have no data/ directory: the git-ignored index is
// uploaded to Blob by scripts/upload-transit-index.ts and read once per process.
async function loadTransitIndex(): Promise<TransitIndex> {
  const path = resolve(process.env.TRANSIT_INDEX_PATH || 'data/transit-index.json');
  if (cachedIndex?.path === path) return cachedIndex.index;

  try {
    const index = JSON.parse(readFileSync(path, 'utf8')) as TransitIndex;
    cachedIndex = { path, index };
    return index;
  } catch {
    if (process.env.BLOB_READ_WRITE_TOKEN) {
      try {
        const body = await readStoreDocument(TRANSIT_INDEX_BLOB_PATH);
        if (body) {
          const index = JSON.parse(body) as TransitIndex;
          cachedIndex = { path, index };
          return index;
        }
      } catch (error) {
        console.warn('Transit index unavailable from Blob:', error);
      }
    }

    throw new ClubError(
      'TRANSIT_INDEX_MISSING',
      "Les horaires de train ne sont pas disponibles : générez data/transit-index.json avec scripts/build-transit-index.ts.",
    );
  }
}

export function realPlannerDeps(): PlannerDeps {
  return {
    generateRoundTrip,
    fetchPOIsAround,
    fetchWeather,
    now: () => new Date(),
    orsApiKey: requireEnv(
      'ORS_API_KEY',
      "La clé ORS_API_KEY est absente : impossible de générer les itinéraires.",
    ),
  };
}

// Shift a "YYYY-MM-DDTHH:mm" local time by a number of minutes.
function shiftLocalTime(value: string, minutes: number): string {
  const [date, time] = value.split('T');
  const [year, month, day] = date.split('-').map(Number);
  const [hours, mins] = time.split(':').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day, hours, mins + minutes));
  const pad = (part: number) => String(part).padStart(2, '0');
  return (
    `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}` +
    `T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`
  );
}

export function realTransitDeps(overrides: { fetchFn?: typeof fetch } = {}): TransitDeps {
  return {
    findStations: async (query) => findStations(query, await loadTransitIndex()),
    checkJourney: async ({ stationId, arriveBy }) => {
      const check = checkJourney({ toId: stationId, arriveBy, index: await loadTransitIndex() });
      const apiKey = process.env.PRIM_API_KEY;
      if (!apiKey) return check;

      try {
        const disruptions = await fetchStationDisruptions({
          stopAreaId: stationId,
          from: shiftLocalTime(arriveBy, -3 * 60),
          to: arriveBy,
          apiKey,
          fetchFn: overrides.fetchFn,
        });
        if (disruptions.length === 0) return check;

        return {
          ...check,
          status: check.status === 'no_journey' ? 'no_journey' : 'disrupted',
          disruptions: [...check.disruptions, ...disruptions],
        };
      } catch (error) {
        console.warn('PRIM disruptions unavailable:', error);
        return check;
      }
    },
    returnTrains: async ({ fromId, after, limit }) =>
      returnTrains({ fromId, after, limit, index: await loadTransitIndex() }),
    nearestStation: async (point) => nearestStation(point, await loadTransitIndex()),
  };
}

export function realWeatherDeps(): WeatherDeps {
  return { fetchWeather, now: () => new Date() };
}

export function realPacersDeps(): PacersDeps {
  return {
    // shortcut: local CSV copy; switch to the Google Sheets API with a service account (sheet stays private) for real use
    fetchPacerSheet() {
      // On Vercel the sheet comes from an env var: the local file is never uploaded.
      if (process.env.PACERS_SHEET_CSV) return process.env.PACERS_SHEET_CSV;
      const path = requireEnv(
        'PACERS_SHEET_CSV_PATH',
        'Le fichier des dispos pacers est absent : définissez PACERS_SHEET_CSV_PATH.',
      );
      try {
        return readFileSync(resolve(path), 'utf8');
      } catch {
        throw new ClubError(
          'PACERS_SHEET_MISSING',
          "Impossible de lire le fichier des dispos pacers : vérifiez PACERS_SHEET_CSV_PATH.",
        );
      }
    },
  };
}

export function realDeps(): ClubDeps {
  // Getters: a missing ORS key must not break the transit tools, and vice versa.
  return {
    get planner() {
      return realPlannerDeps();
    },
    get transit() {
      return realTransitDeps();
    },
    get weather() {
      return realWeatherDeps();
    },
    get pacers() {
      return realPacersDeps();
    },
  };
}

let override: ClubDeps | null = null;

export function setDepsForTests(deps: ClubDeps | null): void {
  override = deps;
}

export function getDeps(): ClubDeps {
  return override ?? realDeps();
}
