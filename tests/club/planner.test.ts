import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { planOuting, type PlannerDeps } from '../../lib/club/planner';
import { ClubError } from '../../lib/club/types';
import { parseGpxContent } from '../../lib/omnitrail/gpxParser';
import { analyzeTrack } from '../../lib/omnitrail/trackAnalyzer';
import type { AidStation, GpxPoint } from '../../lib/omnitrail/types';

const fixturePath = fileURLToPath(new URL('../fixtures/loop-10km.gpx', import.meta.url));
const fixturePoints = parseGpxContent(readFileSync(fixturePath, 'utf8'));
const baseKm = analyzeTrack(fixturePoints).totalDistanceMeters / 1000;

const station = {
  id: 'stop_area:SNCF:87686006',
  name: 'Paris Gare de Lyon',
  lat: fixturePoints[0].lat,
  lon: fixturePoints[0].lon,
};
const NOW = new Date('2026-12-03T08:00:00Z'); // 09:00 in Europe/Paris
const FUTURE_DATE = '2026-12-05T09:00';

// Seeds 1 and 3 are 20 % off target; seed 2 is exact, so it must win.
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
      type: 'Point d’eau',
      distanceFromTrackM: 0,
      hasWater: true,
      hasFood: false,
    };
  });
}

function makeDeps(overrides: Partial<PlannerDeps> = {}): PlannerDeps {
  return {
    generateRoundTrip: (async ({ seed }: { seed: number }) =>
      loopFor(seed)) as unknown as PlannerDeps['generateRoundTrip'],
    fetchPOIs: (async () => waterStations()) as unknown as PlannerDeps['fetchPOIs'],
    fetchWeather: (async () => [
      { timestampSec: 1_800_000_000, temperatureC: 18, isRaining: false },
      { timestampSec: 1_800_003_600, temperatureC: 22, isRaining: false },
    ]) as unknown as PlannerDeps['fetchWeather'],
    now: () => NOW,
    orsApiKey: 'test-key',
    ...overrides,
  };
}

describe('planOuting', () => {
  it('plans each requested group with the best seed', async () => {
    const fetchPOIs = vi.fn(async () => waterStations());
    const deps = makeDeps({
      fetchPOIs: fetchPOIs as unknown as PlannerDeps['fetchPOIs'],
    });

    const plan = await planOuting(
      { station, date: FUTURE_DATE, distancesKm: { easy: baseKm } },
      deps,
    );

    expect(plan.groups).toHaveLength(1);
    const group = plan.groups[0];
    expect(group.group).toBe('easy');
    expect(group.seed).toBe(2);
    expect(group.targetKm).toBe(baseKm);
    expect(group.actualKm).toBeCloseTo(baseKm, 1);
    expect(group.elevationGainM).toBeGreaterThanOrEqual(0);
    expect(group.estimatedTimeHours).toBeGreaterThan(0);
    expect(group.waterPoints.length).toBeGreaterThan(0);
    expect(group.waterPoints[0]).toHaveProperty('name');
    expect(group.longestDryKm).toBeLessThanOrEqual(group.actualKm);
    expect(group.supplies.waterTotalMl).toBeGreaterThan(0);
    expect(group.gpx).toContain('<gpx');
    expect(plan.maxTempC).toBe(22);
    expect(plan.weatherNote).toBeNull();
    expect(plan.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(fetchPOIs).toHaveBeenCalledWith(expect.any(Array), 200);
  });

  it('keeps surviving candidates when one seed fails', async () => {
    const generateRoundTrip = vi.fn(async ({ seed }: { seed: number }) => {
      if (seed === 1) throw new ClubError('ORS_HTTP', 'Erreur réseau simulée.');
      return loopFor(seed);
    });
    const deps = makeDeps({
      generateRoundTrip: generateRoundTrip as unknown as PlannerDeps['generateRoundTrip'],
    });

    const plan = await planOuting(
      { station, date: FUTURE_DATE, distancesKm: { easy: baseKm } },
      deps,
    );

    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0].seed).not.toBe(1);
  });

  it('drops a seed on a network TypeError too', async () => {
    const generateRoundTrip = vi.fn(async ({ seed }: { seed: number }) => {
      if (seed === 1) throw new TypeError('fetch failed');
      return loopFor(seed);
    });
    const deps = makeDeps({
      generateRoundTrip: generateRoundTrip as unknown as PlannerDeps['generateRoundTrip'],
    });

    const plan = await planOuting(
      { station, date: FUTURE_DATE, distancesKm: { easy: baseKm } },
      deps,
    );

    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0].seed).not.toBe(1);
  });

  it('throws ClubError NO_ROUTE naming the group in French when all seeds fail', async () => {
    const generateRoundTrip = vi.fn(async () => {
      throw new ClubError('ORS_HTTP', 'Erreur réseau simulée.');
    });
    const deps = makeDeps({
      generateRoundTrip: generateRoundTrip as unknown as PlannerDeps['generateRoundTrip'],
    });

    const error = await planOuting(
      { station, date: FUTURE_DATE, distancesKm: { easy: baseKm } },
      deps,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('NO_ROUTE');
    expect((error as ClubError).message).toContain('easy');
  });

  it('yields no water points when Overpass fails', async () => {
    const deps = makeDeps({
      fetchPOIs: (async () => {
        throw new Error('Overpass unreachable');
      }) as unknown as PlannerDeps['fetchPOIs'],
    });

    const plan = await planOuting(
      { station, date: FUTURE_DATE, distancesKm: { easy: baseKm } },
      deps,
    );

    const group = plan.groups[0];
    expect(group.waterPoints).toEqual([]);
    expect(group.longestDryKm).toBe(group.actualKm);
  });

  it('rejects past dates', async () => {
    const error = await planOuting(
      { station, date: '2026-12-01T09:00', distancesKm: { easy: baseKm } },
      makeDeps(),
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('DATE_PAST');
  });

  it('plans without weather beyond 16 days', async () => {
    const fetchWeather = vi.fn(async () => []);
    const deps = makeDeps({
      fetchWeather: fetchWeather as unknown as PlannerDeps['fetchWeather'],
    });

    const plan = await planOuting(
      { station, date: '2026-12-25T09:00', distancesKm: { easy: baseKm } },
      deps,
    );

    expect(fetchWeather).not.toHaveBeenCalled();
    expect(plan.maxTempC).toBeNull();
    expect(plan.weatherNote).toBeTruthy();
  });

  it('rejects distances outside 3-60 km', async () => {
    for (const distance of [2.9, 60.1]) {
      const error = await planOuting(
        { station, date: FUTURE_DATE, distancesKm: { easy: distance } },
        makeDeps(),
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ClubError);
      expect((error as ClubError).code).toBe('DISTANCE_RANGE');
    }
  });
});
