import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fetchPOIs } from '../omnitrail/osmClient';
import { fetchWeather } from '../omnitrail/weatherClient';
import { generateRoundTrip } from './ors';
import type { PlannerDeps } from './planner';
import {
  checkJourney,
  findStations,
  type JourneyCheck,
  type StationCandidate,
  type TransitIndex,
} from './transit';
import { ClubError } from './types';

export type TransitDeps = {
  findStations: (query: string) => Promise<StationCandidate[]>;
  checkJourney: (input: { stationId: string; arriveBy: string }) => Promise<JourneyCheck>;
};

export type ClubDeps = {
  planner: PlannerDeps;
  transit: TransitDeps;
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
function loadTransitIndex(): TransitIndex {
  const path = resolve(process.env.TRANSIT_INDEX_PATH || 'data/transit-index.json');
  if (cachedIndex?.path === path) return cachedIndex.index;

  try {
    const index = JSON.parse(readFileSync(path, 'utf8')) as TransitIndex;
    cachedIndex = { path, index };
    return index;
  } catch {
    throw new ClubError(
      'TRANSIT_INDEX_MISSING',
      "Les horaires de train ne sont pas disponibles : générez data/transit-index.json avec scripts/build-transit-index.ts.",
    );
  }
}

export function realPlannerDeps(): PlannerDeps {
  return {
    generateRoundTrip,
    fetchPOIs,
    fetchWeather,
    now: () => new Date(),
    orsApiKey: requireEnv(
      'ORS_API_KEY',
      "La clé ORS_API_KEY est absente : impossible de générer les itinéraires.",
    ),
  };
}

export function realTransitDeps(): TransitDeps {
  return {
    findStations: async (query) => findStations(query, loadTransitIndex()),
    checkJourney: async ({ stationId, arriveBy }) =>
      checkJourney({ toId: stationId, arriveBy, index: loadTransitIndex() }),
  };
}

export function realDeps(): ClubDeps {
  return { planner: realPlannerDeps(), transit: realTransitDeps() };
}

let override: ClubDeps | null = null;

export function setDepsForTests(deps: ClubDeps | null): void {
  override = deps;
}

export function getDeps(): ClubDeps {
  return override ?? realDeps();
}
