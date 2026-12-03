import { getDistance } from 'geolib';
import type { AidStation, GpxPoint } from '../omnitrail/types';

// Water stations near the track, with their position along the loop in km.
// Stations whose nearest track point is farther than `maxDistanceM` are dropped.
export function waterPointsAlong(
  points: GpxPoint[],
  stations: AidStation[],
  maxDistanceM: number,
): { station: AidStation; kmFromStart: number }[] {
  const cumulativeKm: number[] = [0];
  for (let i = 1; i < points.length; i += 1) {
    cumulativeKm.push(cumulativeKm[i - 1] + getDistance(points[i - 1], points[i]) / 1000);
  }

  // shortcut: linear scan per station, upgrade to a spatial index for very long tracks.
  return stations
    .filter((station) => station.hasWater)
    .map((station) => {
      let nearestIndex = 0;
      let nearestM = Infinity;
      for (let i = 0; i < points.length; i += 1) {
        const distanceM = getDistance(points[i], station);
        if (distanceM < nearestM) {
          nearestM = distanceM;
          nearestIndex = i;
        }
      }
      return { station, kmFromStart: cumulativeKm[nearestIndex], nearestM };
    })
    .filter(({ nearestM }) => nearestM <= maxDistanceM)
    .sort((a, b) => a.kmFromStart - b.kmFromStart)
    .map(({ station, kmFromStart }) => ({ station, kmFromStart }));
}

// Longest stretch without water, counting the start and the finish as boundaries.
export function longestDryKm(totalKm: number, waterKms: number[]): number {
  const stops = [0, ...waterKms, totalKm].sort((a, b) => a - b);
  let longest = 0;
  for (let i = 1; i < stops.length; i += 1) {
    longest = Math.max(longest, stops[i] - stops[i - 1]);
  }
  return longest;
}

// A usable loop closes near its start and stays within 25 % of the requested distance.
export function isValidLoop(points: GpxPoint[], targetKm: number, actualKm: number): boolean {
  if (points.length < 2) return false;
  const gapM = getDistance(points[0], points[points.length - 1]);
  return gapM <= 300 && Math.abs(actualKm - targetKm) / targetKm <= 0.25;
}

// Lower is better: distance error plus the longest dry gap.
export function scoreCandidate(targetKm: number, actualKm: number, dryKm: number): number {
  return (10 * Math.abs(actualKm - targetKm)) / targetKm + dryKm;
}
