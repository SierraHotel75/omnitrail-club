import { fetchPOIs } from '../omnitrail/osmClient';
import { fetchWeather } from '../omnitrail/weatherClient';
import { generateRoundTrip } from './ors';
import type { PlannerDeps } from './planner';
import { checkJourney, findStations, type JourneyCheck, type StationCandidate } from './transit';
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
    findStations: (query) =>
      findStations(query, {
        apiKey: requireEnv(
          'SNCF_API_KEY',
          'La clé SNCF_API_KEY est absente : impossible de chercher les gares.',
        ),
      }),
    checkJourney: ({ stationId, arriveBy }) =>
      checkJourney({
        fromId: requireEnv(
          'CLUB_HOME_STATION_ID',
          "La gare de départ CLUB_HOME_STATION_ID n'est pas configurée.",
        ),
        toId: stationId,
        arriveBy,
        apiKey: requireEnv(
          'SNCF_API_KEY',
          'La clé SNCF_API_KEY est absente : impossible de vérifier les trains.',
        ),
      }),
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
