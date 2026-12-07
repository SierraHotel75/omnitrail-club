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

// Flat start and end plateaus make the smoothed elevation gain exactly `gainM`.
function elevationAt(index: number, gainM: number): number {
  const last = fixturePoints.length - 1;
  if (index < 10) return 0;
  if (index > last - 10) return gainM;
  return (gainM * (index - 10)) / (last - 20);
}

// The fixture track scaled by `factor`, with a controlled elevation profile.
function loopSized(factor: number, gainM: number): GpxPoint[] {
  return fixturePoints.map((point, index) => ({
    lat: station.lat + (point.lat - fixturePoints[0].lat) * factor,
    lon: station.lon + (point.lon - fixturePoints[0].lon) * factor,
    ele: elevationAt(index, gainM),
  }));
}

// Seed 2 lands on the target; seeds 1 and 3 are 20 % off and still valid.
function loopAt(lengthKm: number, gainM: number, seed = 2): GpxPoint[] {
  const factor = (lengthKm / baseKm) * (seed === 1 ? 1.2 : seed === 2 ? 1 : 0.8);
  return loopSized(factor, gainM);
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
    generateRoundTrip: (async ({ lengthKm, seed }: { lengthKm: number; seed: number }) => ({
      points: loopAt(lengthKm, lengthKm < 15 ? 300 : 600, seed),
      trailShare: 0,
    })) as unknown as PlannerDeps['generateRoundTrip'],
    fetchPOIsAround: (async () => waterStations()) as unknown as PlannerDeps['fetchPOIsAround'],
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
  it('plans each requested loop with the best seed', async () => {
    const fetchPOIsAround = vi.fn(async () => waterStations());
    const deps = makeDeps({
      fetchPOIsAround: fetchPOIsAround as unknown as PlannerDeps['fetchPOIsAround'],
    });

    const plan = await planOuting(
      { station, date: FUTURE_DATE, loopsKm: { main: baseKm } },
      deps,
    );

    expect(plan.loops).toHaveLength(1);
    const loop = plan.loops[0];
    expect(loop.loop).toBe('main');
    expect(loop.seed).toBe(2);
    expect(loop.targetKm).toBe(baseKm);
    expect(loop.actualKm).toBeCloseTo(baseKm, 1);
    expect(loop.elevationGainM).toBeGreaterThanOrEqual(0);
    expect(loop.waterPoints.length).toBeGreaterThan(0);
    expect(loop.waterPoints[0]).toHaveProperty('name');
    expect(loop.longestDryKm).toBeLessThanOrEqual(loop.actualKm);
    expect(loop.gpx).toContain('<gpx');
    expect(plan.maxTempC).toBe(22);
    expect(plan.weatherNote).toBeNull();
    expect(plan.waterDataUnavailable).toBe(false);
    expect(plan.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(fetchPOIsAround).toHaveBeenCalledTimes(1);
    expect(fetchPOIsAround).toHaveBeenCalledWith(
      { lat: station.lat, lon: station.lon },
      expect.any(Number),
    );

    expect(plan.groups.map((group) => group.group)).toEqual([
      'easy',
      'intermediate',
      'fast',
    ]);
    for (const group of plan.groups) {
      expect(group.loop).toBe('main');
      expect(group.durationHours).toBeGreaterThan(0);
      expect(group.finishTime).toMatch(/^\d{2}:\d{2}$/);
      expect(group.supplies.waterTotalMl).toBeGreaterThan(0);
    }
  });

  it('keeps the candidate with more D+ at the same distance', async () => {
    const generateRoundTrip = vi.fn(
      async ({ seed }: { seed: number }) => ({
        points: loopSized(1, seed === 1 ? 200 : 500),
        trailShare: 0,
      }),
    );
    const deps = makeDeps({
      generateRoundTrip: generateRoundTrip as unknown as PlannerDeps['generateRoundTrip'],
    });

    const plan = await planOuting(
      { station, date: FUTURE_DATE, loopsKm: { main: baseKm } },
      deps,
    );

    expect(plan.loops[0].elevationGainM).toBeGreaterThan(450);
  });

  it('keeps the trail-heavy loop when D+ is equal', async () => {
    const generateRoundTrip = vi.fn(
      async ({ seed }: { seed: number }) => ({
        points: loopSized(1, 300),
        trailShare: seed === 1 ? 0.1 : 0.8,
      }),
    );
    const deps = makeDeps({
      generateRoundTrip: generateRoundTrip as unknown as PlannerDeps['generateRoundTrip'],
    });

    const plan = await planOuting(
      { station, date: FUTURE_DATE, loopsKm: { main: baseKm } },
      deps,
    );

    expect(plan.loops[0].trailShare).toBeCloseTo(0.8);
  });

  it('prefers a loop within 10 % of the distance over a hilly one', async () => {
    const generateRoundTrip = vi.fn(
      async ({ seed }: { seed: number }) =>
        seed === 1
          ? { points: loopSized(1.15, 900), trailShare: 0.9 }
          : { points: loopSized(1, 100), trailShare: 0.1 },
    );
    const deps = makeDeps({
      generateRoundTrip: generateRoundTrip as unknown as PlannerDeps['generateRoundTrip'],
    });

    const plan = await planOuting(
      { station, date: FUTURE_DATE, loopsKm: { main: baseKm } },
      deps,
    );

    expect(plan.loops[0].actualKm).toBeCloseTo(baseKm, 1);
    expect(plan.loops[0].elevationGainM).toBeLessThan(200);
  });

  it('keeps surviving candidates when one seed fails', async () => {
    const generateRoundTrip = vi.fn(
      async ({ lengthKm, seed }: { lengthKm: number; seed: number }) => {
        if (seed === 1) throw new ClubError('ORS_HTTP', 'Erreur réseau simulée.');
        return { points: loopAt(lengthKm, 600, seed), trailShare: 0 };
      },
    );
    const deps = makeDeps({
      generateRoundTrip: generateRoundTrip as unknown as PlannerDeps['generateRoundTrip'],
    });

    const plan = await planOuting(
      { station, date: FUTURE_DATE, loopsKm: { main: baseKm } },
      deps,
    );

    expect(plan.loops).toHaveLength(1);
    expect(plan.loops[0].seed).not.toBe(1);
  });

  it('drops a seed on a network TypeError too', async () => {
    const generateRoundTrip = vi.fn(
      async ({ lengthKm, seed }: { lengthKm: number; seed: number }) => {
        if (seed === 1) throw new TypeError('fetch failed');
        return { points: loopAt(lengthKm, 600, seed), trailShare: 0 };
      },
    );
    const deps = makeDeps({
      generateRoundTrip: generateRoundTrip as unknown as PlannerDeps['generateRoundTrip'],
    });

    const plan = await planOuting(
      { station, date: FUTURE_DATE, loopsKm: { main: baseKm } },
      deps,
    );

    expect(plan.loops).toHaveLength(1);
    expect(plan.loops[0].seed).not.toBe(1);
  });

  it('throws ClubError NO_ROUTE naming the loop in French when all seeds fail', async () => {
    const generateRoundTrip = vi.fn(async () => {
      throw new ClubError('ORS_HTTP', 'Erreur réseau simulée.');
    });
    const deps = makeDeps({
      generateRoundTrip: generateRoundTrip as unknown as PlannerDeps['generateRoundTrip'],
    });

    const error = await planOuting(
      { station, date: FUTURE_DATE, loopsKm: { main: baseKm } },
      deps,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('NO_ROUTE');
    expect((error as ClubError).message).toContain('main');
    expect((error as ClubError).message).toContain('principale');
  });

  it('yields no water points when Overpass fails, and flags the data as unavailable', async () => {
    const deps = makeDeps({
      fetchPOIsAround: (async () => {
        throw new Error('Overpass unreachable');
      }) as unknown as PlannerDeps['fetchPOIsAround'],
    });

    const plan = await planOuting(
      { station, date: FUTURE_DATE, loopsKm: { main: baseKm } },
      deps,
    );

    expect(plan.waterDataUnavailable).toBe(true);
    const loop = plan.loops[0];
    expect(loop.waterPoints).toEqual([]);
    expect(loop.longestDryKm).toBe(loop.actualKm);
  });

  it('runs the discovery loop alone and the three paced groups on the main loop', async () => {
    // Exact target loops: this test checks pacing, not seed scoring.
    const fetchPOIsAround = vi.fn(async () => []);
    const deps = makeDeps({
      generateRoundTrip: (async ({ lengthKm }: { lengthKm: number }) => ({
        points: loopAt(lengthKm, lengthKm < 15 ? 300 : 600, 2),
        trailShare: 0,
      })) as unknown as PlannerDeps['generateRoundTrip'],
      fetchPOIsAround: fetchPOIsAround as unknown as PlannerDeps['fetchPOIsAround'],
    });
    const plan = await planOuting(
      { station, date: FUTURE_DATE, loopsKm: { discovery: 12, main: 22 } },
      deps,
    );

    expect(plan.loops.map((loop) => loop.loop)).toEqual(['discovery', 'main']);
    expect(plan.groups.map((group) => group.group)).toEqual([
      'discovery',
      'easy',
      'intermediate',
      'fast',
    ]);
    // One Overpass query for the whole outing, radius from the longest loop (22 km).
    expect(fetchPOIsAround).toHaveBeenCalledTimes(1);
    expect(fetchPOIsAround).toHaveBeenCalledWith(
      { lat: station.lat, lon: station.lon },
      22_000 / 2 + 1000,
    );

    const main = plan.loops.find((loop) => loop.loop === 'main');
    const easy = plan.groups.find((group) => group.group === 'easy');
    const fast = plan.groups.find((group) => group.group === 'fast');
    expect(main).toBeDefined();
    expect(main?.gpx).toContain('<gpx');
    expect(easy?.loop).toBe('main');
    expect(fast?.loop).toBe('main');
    expect(easy?.finishTime).toBe('12:00');
    expect(fast?.finishTime).toBe('11:29');
  });

  it('rejects past dates', async () => {
    const error = await planOuting(
      { station, date: '2026-12-01T09:00', loopsKm: { main: baseKm } },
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
      { station, date: '2026-12-25T09:00', loopsKm: { main: baseKm } },
      deps,
    );

    expect(fetchWeather).not.toHaveBeenCalled();
    expect(plan.maxTempC).toBeNull();
    expect(plan.weatherNote).toBeTruthy();
  });

  it('rejects distances outside 3-60 km', async () => {
    for (const distance of [2.9, 60.1]) {
      const error = await planOuting(
        { station, date: FUTURE_DATE, loopsKm: { main: distance } },
        makeDeps(),
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ClubError);
      expect((error as ClubError).code).toBe('DISTANCE_RANGE');
    }
  });
});
