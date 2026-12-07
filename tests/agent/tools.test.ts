import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import checkTransit from '../../agent/tools/check_transit';
import findStation from '../../agent/tools/find_station';
import planOutingTool from '../../agent/tools/plan_outing';
import { realPlannerDeps, setDepsForTests, type ClubDeps } from '../../lib/club/deps';
import type { PlannerDeps } from '../../lib/club/planner';
import { getPlan, resetStoreForTests, saveGpx } from '../../lib/club/store';
import type { JourneyCheck, StationCandidate } from '../../lib/club/transit';
import { parseGpxContent } from '../../lib/omnitrail/gpxParser';
import { analyzeTrack } from '../../lib/omnitrail/trackAnalyzer';
import type { AidStation, GpxPoint } from '../../lib/omnitrail/types';

const fixturePath = fileURLToPath(new URL('../fixtures/loop-10km.gpx', import.meta.url));
const fixtureGpx = readFileSync(fixturePath, 'utf8');
const fixturePoints = parseGpxContent(fixtureGpx);
const fixtureStats = analyzeTrack(fixturePoints);
const baseKm = fixtureStats.totalDistanceMeters / 1000;

const station = {
  id: 'stop_area:SNCF:87686006',
  name: 'Paris Gare de Lyon',
  lat: fixturePoints[0].lat,
  lon: fixturePoints[0].lon,
};
const NOW = new Date('2026-12-03T08:00:00Z'); // 09:00 in Europe/Paris
const FUTURE_DATE = '2026-12-05T09:00';

function loopFor(seed: number): GpxPoint[] {
  const factor = seed === 1 ? 1.2 : seed === 2 ? 1 : 0.8;
  return fixturePoints.map((point) => ({
    lat: station.lat + (point.lat - fixturePoints[0].lat) * factor,
    lon: station.lon + (point.lon - fixturePoints[0].lon) * factor,
    ele: point.ele,
  }));
}

function waterStations(): AidStation[] {
  return [0.25, 0.6].map((ratio, index) => {
    const point = fixturePoints[Math.floor(fixturePoints.length * ratio)];
    return {
      id: `water-${index}`,
      name: `Point d'eau ${index}`,
      lat: point.lat,
      lon: point.lon,
      type: 'Fontaine',
      distanceFromTrackM: 0,
      hasWater: true,
      hasFood: false,
    };
  });
}

// defineTool executors may stream snapshots; tests keep the final one.
async function finalOutput<T>(result: T | AsyncIterable<T>): Promise<T> {
  if (Symbol.asyncIterator in Object(result)) {
    let last: T | undefined;
    for await (const value of result as AsyncIterable<T>) last = value;
    if (last === undefined) throw new Error('tool produced no output');
    return last;
  }
  return result as T;
}

const candidates: StationCandidate[] = [
  { id: 'stop_area:SNCF:1', name: 'Chantilly-Gouvieux', lat: 49.17, lon: 2.47 },
  { id: 'stop_area:SNCF:2', name: 'Chantilly (Oise)', lat: 49.19, lon: 2.5 },
];

const journey: JourneyCheck = {
  status: 'disrupted',
  departure: '2026-12-05T06:30',
  arrival: '2026-12-05T07:10',
  disruptions: ['Travaux entre Paris et Creil'],
  boardings: [],
};

function makeDeps(): ClubDeps {
  const planner: PlannerDeps = {
    generateRoundTrip: (async ({ seed }: { seed: number }) => ({
      points: loopFor(seed),
      trailShare: 0,
    })) as unknown as PlannerDeps['generateRoundTrip'],
    fetchPOIsAround: (async () => waterStations()) as unknown as PlannerDeps['fetchPOIsAround'],
    fetchWeather: (async () => [
      { timestampSec: 1_800_000_000, temperatureC: 15, isRaining: false },
    ]) as unknown as PlannerDeps['fetchWeather'],
    now: () => NOW,
    orsApiKey: 'test-key',
  };
  return {
    planner,
    weather: {
      fetchWeather: planner.fetchWeather,
      now: planner.now,
    },
    transit: {
      findStations: vi.fn(async () => candidates),
      checkJourney: vi.fn(async () => journey),
      nearestStation: vi.fn(async () => null),
    },
    pacers: {
      fetchPacerSheet: () => '',
    },
  };
}

beforeEach(() => {
  resetStoreForTests();
});

afterEach(() => {
  setDepsForTests(null);
  resetStoreForTests();
});

describe('plan_outing tool', () => {
  it('stores the plan and returns a French message', async () => {
    setDepsForTests(makeDeps());

    const output = await finalOutput(await planOutingTool.execute({
      stationId: station.id,
      stationName: station.name,
      lat: station.lat,
      lon: station.lon,
      date: FUTURE_DATE,
      loopsKm: { main: baseKm },
    }, {} as never));

    expect(await getPlan(output.plan.id)).toEqual(output.plan);
    expect(output.plan.groups.map((group) => group.group)).toEqual([
      'easy',
      'intermediate',
      'fast',
    ]);
    expect(output.message).toContain('Paris Gare de Lyon');
    expect(output.message).toContain('Easy');
  });

  it('shows the model a summary without the GPX strings', async () => {
    setDepsForTests(makeDeps());

    const output = await finalOutput(await planOutingTool.execute({
      stationId: station.id,
      stationName: station.name,
      lat: station.lat,
      lon: station.lon,
      date: FUTURE_DATE,
      loopsKm: { main: baseKm },
    }, {} as never));
    const modelOutput = await planOutingTool.toModelOutput!(output);
    const text = modelOutput.type === 'text' ? modelOutput.value : JSON.stringify(modelOutput);

    expect(text).toContain(output.plan.id);
    expect(text).toContain('easy');
    expect(text).not.toContain('<trkpt');
    expect(text).not.toContain('<?xml');
  });

  it('uses the organizer GPX as the main loop unchanged, without ORS', async () => {
    const generateRoundTrip = vi.fn(async () => {
      throw new Error('ORS must not be called for a custom GPX');
    });
    const deps = makeDeps();
    deps.planner.generateRoundTrip =
      generateRoundTrip as unknown as PlannerDeps['generateRoundTrip'];
    setDepsForTests(deps);
    await saveGpx('gpx-main', fixtureGpx);

    const output = await finalOutput(await planOutingTool.execute({
      stationId: station.id,
      stationName: station.name,
      lat: station.lat,
      lon: station.lon,
      date: FUTURE_DATE,
      loopsKm: { main: 22 },
      customGpxId: 'gpx-main',
    }, {} as never));

    const main = output.plan.loops.find((loop) => loop.loop === 'main');
    expect(generateRoundTrip).not.toHaveBeenCalled();
    expect(main).toBeDefined();
    expect(main?.gpx).toBe(fixtureGpx);
    expect(main?.actualKm).toBeCloseTo(fixtureStats.totalDistanceMeters / 1000, 5);
    expect(main?.elevationGainM).toBeCloseTo(fixtureStats.totalElevationGain, 5);
    expect(main?.trailShare).toBeUndefined();
    expect(main?.waterPoints.length).toBeGreaterThan(0);
    expect(output.plan.groups.map((group) => group.group)).toEqual([
      'easy',
      'intermediate',
      'fast',
    ]);
    expect(output.message).toContain('Boucle Principale');
    expect(await getPlan(output.plan.id)).toEqual(output.plan);
  });

  it('keeps the discovery loop generated around a custom main loop', async () => {
    const generateRoundTrip = vi.fn(async ({ seed }: { seed: number }) => ({
      points: loopFor(seed),
      trailShare: 0.5,
    }));
    const deps = makeDeps();
    deps.planner.generateRoundTrip =
      generateRoundTrip as unknown as PlannerDeps['generateRoundTrip'];
    setDepsForTests(deps);
    await saveGpx('gpx-main', fixtureGpx);

    const output = await finalOutput(await planOutingTool.execute({
      stationId: station.id,
      stationName: station.name,
      lat: station.lat,
      lon: station.lon,
      date: FUTURE_DATE,
      loopsKm: { discovery: baseKm, main: 22 },
      customGpxId: 'gpx-main',
    }, {} as never));

    expect(output.plan.loops.map((loop) => loop.loop)).toEqual(['discovery', 'main']);
    expect(output.plan.loops.find((loop) => loop.loop === 'discovery')?.trailShare).toBe(0.5);
    expect(output.plan.loops.find((loop) => loop.loop === 'main')?.gpx).toBe(fixtureGpx);
    // Six seeds for the generated discovery loop only.
    expect(generateRoundTrip).toHaveBeenCalledTimes(6);
  });

  it('rejects an unknown custom GPX id in French', async () => {
    setDepsForTests(makeDeps());

    await expect(
      planOutingTool.execute({
        stationId: station.id,
        stationName: station.name,
        lat: station.lat,
        lon: station.lon,
        date: FUTURE_DATE,
        loopsKm: { main: 22 },
        customGpxId: 'missing-gpx',
      }, {} as never),
    ).rejects.toThrow(/GPX/);
  });
});

describe('find_station tool', () => {
  it('returns the station candidates', async () => {
    const deps = makeDeps();
    setDepsForTests(deps);

    const output = await finalOutput(
      await findStation.execute({ query: 'Chantilly' }, {} as never),
    );

    expect(output.candidates).toEqual(candidates);
    expect(deps.transit.findStations).toHaveBeenCalledWith('Chantilly');
  });
});

describe('check_transit tool', () => {
  it('returns the journey status', async () => {
    const deps = makeDeps();
    setDepsForTests(deps);

    const output = await finalOutput(
      await checkTransit.execute({
        stationId: 'stop_area:SNCF:1',
        arriveBy: '2026-12-05T08:30',
      }, {} as never),
    );

    expect(output.status).toBe('disrupted');
    expect(output.disruptions).toEqual(journey.disruptions);
    expect(deps.transit.checkJourney).toHaveBeenCalledWith({
      stationId: 'stop_area:SNCF:1',
      arriveBy: '2026-12-05T08:30',
    });
  });
});

describe('realPlannerDeps', () => {
  it('fails at call time with a French error when ORS_API_KEY is missing', () => {
    const previous = process.env.ORS_API_KEY;
    delete process.env.ORS_API_KEY;
    try {
      expect(() => realPlannerDeps()).toThrow(/ORS_API_KEY/);
      expect(() => realPlannerDeps()).toThrow(/clé/i);
    } finally {
      if (previous !== undefined) process.env.ORS_API_KEY = previous;
    }
  });
});
