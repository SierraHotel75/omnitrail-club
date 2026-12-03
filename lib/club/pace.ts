import type { GroupId, LoopId } from './types';

// Climb counts at 100 m of elevation gain per effort kilometre.
export function effortKm(km: number, elevationGainM: number): number {
  return km + elevationGainM / 100;
}

// Effort speed in km/h: easy is the 3 h reference on 22 km + 600 m,
// intermediate is 10 % faster and fast 10 % faster again.
export const GROUP_EFFORT_KMH: Record<GroupId, number> = {
  discovery: 8,
  easy: 28 / 3,
  intermediate: (28 / 3) * 1.1,
  fast: (28 / 3) * 1.21,
};

export const LOOP_OF: Record<GroupId, LoopId> = {
  discovery: 'discovery',
  easy: 'main',
  intermediate: 'main',
  fast: 'main',
};

export function groupDurationHours(
  group: GroupId,
  km: number,
  elevationGainM: number,
): number {
  return effortKm(km, elevationGainM) / GROUP_EFFORT_KMH[group];
}
