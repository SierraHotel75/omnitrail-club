import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseGpxContent } from '../lib/omnitrail/gpxParser';
import { analyzeTrack, defaultRunnerProfile } from '../lib/omnitrail/trackAnalyzer';

const fixturePath = fileURLToPath(new URL('./fixtures/loop-10km.gpx', import.meta.url));
const FIXTURE_DISTANCE_METERS = 10_000;
const DISTANCE_TOLERANCE = 0.1;

describe('omni-trail core smoke test', () => {
  it('analyzes the 10 km fixture with a plausible distance and duration', () => {
    const points = parseGpxContent(readFileSync(fixturePath, 'utf8'));

    expect(points).toHaveLength(200);

    const stats = analyzeTrack(points);

    expect(stats.totalDistanceMeters).toBeGreaterThan(
      FIXTURE_DISTANCE_METERS * (1 - DISTANCE_TOLERANCE),
    );
    expect(stats.totalDistanceMeters).toBeLessThan(
      FIXTURE_DISTANCE_METERS * (1 + DISTANCE_TOLERANCE),
    );
    expect(stats.estimatedTimeHours).toBeGreaterThan(0);
    expect(defaultRunnerProfile.referenceSpeedKmh).toBeGreaterThan(0);
  });
});
