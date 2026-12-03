// Water and food needed for a run, from the Spec values table.
export function computeSupplies(input: {
  estimatedTimeHours: number;
  totalKm: number;
  dryKm: number;
  maxTempC: number | null;
}): {
  waterTotalMl: number;
  waterCarryMl: number;
  foodKcal: number;
  gels: number;
  ratePerHourMl: number;
} {
  const ratePerHourMl = input.maxTempC !== null && input.maxTempC >= 20 ? 750 : 500;
  const waterTotalMl = Math.ceil((ratePerHourMl * input.estimatedTimeHours) / 250) * 250;

  const longestDryHours =
    input.totalKm > 0 ? (input.estimatedTimeHours * input.dryKm) / input.totalKm : 0;
  const waterCarryMl = Math.max(
    250,
    Math.ceil((ratePerHourMl * longestDryHours) / 250) * 250,
  );

  const foodKcal = input.estimatedTimeHours < 1 ? 0 : Math.round(250 * input.estimatedTimeHours);
  const gels = Math.ceil(foodKcal / 100);

  return { waterTotalMl, waterCarryMl, foodKcal, gels, ratePerHourMl };
}
