import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  isValidLoop,
  longestDryKm,
  scoreCandidate,
  waterPointsAlong,
} from '../../lib/club/water';
import { parseGpxContent } from '../../lib/omnitrail/gpxParser';
import { analyzeTrack } from '../../lib/omnitrail/trackAnalyzer';
import type { AidStation } from '../../lib/omnitrail/types';

const fixturePath = fileURLToPath(new URL('../fixtures/loop-10km.gpx', import.meta.url));
const points = parseGpxContent(readFileSync(fixturePath, 'utf8'));
const actualKm = analyzeTrack(points).totalDistanceMeters / 1000;

function stationAt(index: number, hasWater: boolean): AidStation {
  return {
    id: `station-${index}`,
    name: `Station ${index}`,
    lat: points[index].lat,
    lon: points[index].lon,
    type: 'Point d\u2019eau',
    distanceFromTrackM: 0,
    hasWater,
    hasFood: false,
  };
}

describe('waterPointsAlong', () => {
  it('keeps only water stations, projected to the nearest track point and sorted by km', () => {
    const result = waterPointsAlong(points, [stationAt(50, true), stationAt(150, false)], 200);

    expect(result).toHaveLength(1);
    expect(result[0].station.id).toBe('station-50');
    expect(result[0].kmFromStart).toBeGreaterThan(1);
    expect(result[0].kmFromStart).toBeLessThan(4);
  });

  it('drops water stations farther than maxDistanceM from the track', () => {
    const onTrack = stationAt(50, true);
    // ~555 m north of a track point, well beyond the 200 m water radius.
    const farAway: AidStation = {
      ...stationAt(80, true),
      id: 'station-far',
      lat: points[80].lat + 0.005,
    };

    const result = waterPointsAlong(points, [onTrack, farAway], 200);

    expect(result.map((point) => point.station.id)).toEqual(['station-50']);
  });
});

describe('longestDryKm', () => {
  it('returns the longest gap between water points', () => {
    expect(longestDryKm(20, [5, 12])).toBe(8);
  });

  it('returns the whole distance when there is no water point', () => {
    expect(longestDryKm(10, [])).toBe(10);
  });
});

describe('isValidLoop', () => {
  it('accepts the closed fixture loop at its own length', () => {
    expect(isValidLoop(points, actualKm, actualKm)).toBe(true);
  });

  it('rejects a loop whose last point is 500 m away from the first', () => {
    const open = [...points];
    open[open.length - 1] = { ...open[0], lat: open[0].lat + 0.0045 };

    expect(isValidLoop(open, actualKm, actualKm)).toBe(false);
  });

  it('rejects a candidate off target by more than 25 %', () => {
    expect(isValidLoop(points, 10, 13)).toBe(false);
  });
});

describe('scoreCandidate', () => {
  it('combines distance error and longest dry gap', () => {
    expect(scoreCandidate(10, 11, 3)).toBe(4);
  });
});
