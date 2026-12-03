import { describe, expect, it } from 'vitest';
import { computeSupplies } from '../../lib/club/supplies';

describe('computeSupplies', () => {
  it('sizes water and food for a warm two-hour run', () => {
    const supplies = computeSupplies({
      estimatedTimeHours: 2,
      totalKm: 20,
      dryKm: 10,
      maxTempC: 25,
    });

    expect(supplies.ratePerHourMl).toBe(750);
    expect(supplies.waterTotalMl).toBe(1500);
    expect(supplies.waterCarryMl).toBe(750);
    expect(supplies.foodKcal).toBe(500);
    expect(supplies.gels).toBe(5);
  });

  it('uses the base rate and no food under one hour', () => {
    const supplies = computeSupplies({
      estimatedTimeHours: 0.8,
      totalKm: 8,
      dryKm: 8,
      maxTempC: null,
    });

    expect(supplies.ratePerHourMl).toBe(500);
    expect(supplies.waterTotalMl).toBe(500);
    expect(supplies.waterCarryMl).toBe(500);
    expect(supplies.foodKcal).toBe(0);
    expect(supplies.gels).toBe(0);
  });
});
