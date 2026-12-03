import { describe, expect, it } from 'vitest';
import {
  GROUP_EFFORT_KMH,
  LOOP_OF,
  effortKm,
  groupDurationHours,
} from '../../lib/club/pace';

describe('effortKm', () => {
  it('counts 100 m of climb as one effort kilometre', () => {
    expect(effortKm(22, 600)).toBe(28);
    expect(effortKm(12, 300)).toBe(15);
  });
});

describe('GROUP_EFFORT_KMH', () => {
  it('pins the effort speed of each group', () => {
    expect(GROUP_EFFORT_KMH.discovery).toBe(8);
    expect(GROUP_EFFORT_KMH.easy).toBeCloseTo(28 / 3, 10);
    expect(GROUP_EFFORT_KMH.intermediate).toBeCloseTo((28 / 3) * 1.1, 10);
    expect(GROUP_EFFORT_KMH.fast).toBeCloseTo((28 / 3) * 1.21, 10);
  });
});

describe('LOOP_OF', () => {
  it('sends discovery alone and the three paced groups on the main loop', () => {
    expect(LOOP_OF).toEqual({
      discovery: 'discovery',
      easy: 'main',
      intermediate: 'main',
      fast: 'main',
    });
  });
});

describe('groupDurationHours', () => {
  it('takes 3 h for easy on a 22 km / 600 m loop', () => {
    expect(groupDurationHours('easy', 22, 600)).toBeCloseTo(3, 10);
  });

  it('is 10 % faster for intermediate and 10 % faster again for fast', () => {
    expect(groupDurationHours('intermediate', 22, 600)).toBeCloseTo(2.727, 3);
    expect(groupDurationHours('fast', 22, 600)).toBeCloseTo(2.479, 3);
  });

  it('takes 1 h 52 min for discovery on a 12 km / 300 m loop', () => {
    expect(groupDurationHours('discovery', 12, 300)).toBe(1.875);
  });
});
