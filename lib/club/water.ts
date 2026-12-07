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

export type LoopCandidate = {
  targetKm: number;
  actualKm: number;
  elevationGainM: number;
  trailShare: number;
  dryKm: number;
};

// Owner priority: distance band first, then D+, then trail share, dry km last.
const DISTANCE_TOLERANCE = 0.1;
const ELEVATION_TOLERANCE = 0.05;

// True when `candidate` should replace `best`: a loop within ±10 % of the
// target beats any other distance, then the most D+ wins (within 5 % counts
// as a tie), then the most trails, then the shortest dry gap.
export function betterCandidate(candidate: LoopCandidate, best: LoopCandidate): boolean {
  const candidateError = Math.abs(candidate.actualKm - candidate.targetKm) / candidate.targetKm;
  const bestError = Math.abs(best.actualKm - best.targetKm) / best.targetKm;

  const candidateOnTarget = candidateError <= DISTANCE_TOLERANCE;
  const bestOnTarget = bestError <= DISTANCE_TOLERANCE;
  if (candidateOnTarget !== bestOnTarget) return candidateOnTarget;
  if (!candidateOnTarget && candidateError !== bestError) return candidateError < bestError;

  const gainReference = Math.max(candidate.elevationGainM, best.elevationGainM, 1);
  const gainGap = Math.abs(candidate.elevationGainM - best.elevationGainM) / gainReference;
  if (gainGap > ELEVATION_TOLERANCE) return candidate.elevationGainM > best.elevationGainM;
  if (candidate.trailShare !== best.trailShare) return candidate.trailShare > best.trailShare;
  return candidate.dryKm < best.dryKm;
}
