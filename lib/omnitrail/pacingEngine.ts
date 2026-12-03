import type { RunnerProfile, RunnerState, EnvironmentConditions } from './runnerTypes';

// Add a small penalty based on the total carried mass.
// LOAD_PENALTY_PER_KG removed

// Estimate the time needed to cover one GPX segment based on the runner's reference pace, slope, terrain, and carried weight.
export function calculateSegmentTime(
  segmentDistanceM: number,
  elevationDeltaM: number,
  currentAltitudeM: number,
  profile: RunnerProfile,
  state: RunnerState,
  environment: EnvironmentConditions,
): { timeSeconds: number; caloriesBurned: number } {
  // Use the horizontal distance as a fallback to avoid division by zero for very short segments.
  const horizontalDistanceM = Math.max(segmentDistanceM, 1);
  const gradient = elevationDeltaM / horizontalDistanceM;

  // Start from the runner's own reference pace on a flat, easy outing.
  const referenceSpeedMs = profile.referenceSpeedKmh / 3.6;

  // Minetti (2002) energy cost of running polynomial.
  // Validated for gradients between -0.45 and 0.45. Clamp to avoid polynomial divergence.
  const i = Math.max(-0.45, Math.min(0.45, gradient));
  const cost = 155.4 * Math.pow(i, 5) - 30.4 * Math.pow(i, 4) - 43.3 * Math.pow(i, 3) + 46.3 * Math.pow(i, 2) + 19.5 * i + 3.6;
  const flatCost = 3.6; // cost when i = 0

  // Assuming constant energy output, speed is inversely proportional to metabolic cost.
  const slopeFactor = flatCost / cost;

  // Convert carried water to a mass penalty, which slightly slows the pace.
  const currentWaterKg = Math.max(0, state.currentWaterMl) / 1000;
  // Convert carried food to a mass penalty (approx 400 kcal per 100g, so 0.25g per kcal)
  const currentFoodKg = Math.max(0, state.currentFoodKcal || 0) * 0.00025;
  const totalCarryKg = profile.baseGearWeightKg + currentWaterKg + currentFoodKg;
  // Uncapped load penalty (each kg adds to penalty)
  const loadFactor = profile.bodyWeightKg / (profile.bodyWeightKg + totalCarryKg);
  // loadFactor uses true mass ratio

  // Calculate ITRA km-effort (1m elevation gain = 10m flat distance equivalent).
  const cumulativeEffortM = state.cumulativeDistanceM + state.cumulativeElevationGainM * 10;

  // Riegel fatigue factor for ultra trail.
  // S2 = S1 * (D1/D2)^enduranceIndex. We assume reference speed is maintainable for a 10km (10,000m) effort.
  // To prevent the factor from increasing speed at short distances, we clamp the min distance at 10,000m.
  const effectiveDistanceM = Math.max(10000, cumulativeEffortM);
  const riegelExp = profile.enduranceIndex !== undefined ? profile.enduranceIndex : 0.15;
  const fatigueFactor = Math.pow(effectiveDistanceM / 10000, -riegelExp);

  // Altitude factor (hypoxia): VO2max drops ~10% per 1000m above 1500m.
  const hypoxiaFactor = currentAltitudeM > 1500 
    ? Math.max(0.5, 1 - ((currentAltitudeM - 1500) / 1000) * 0.10) 
    : 1;

  // Eccentric muscle damage (quad destruction from downhills).
  // Applies primarily to downhill segments where damaged quads cannot absorb impact.
  let eccentricDamageFactor = 1;
  if (gradient < 0) {
    const dMinusKm = state.cumulativeElevationLossM / 1000;
    // Up to 40% speed loss on downhills after massive accumulated descent (~8% per 1000m D-).
    eccentricDamageFactor = Math.max(0.6, 1 - (dMinusKm * 0.08));
  }

  // Dynamic technicality: technical terrain slows runners down much more on steep downhills 
  // than on steep uphills (where speed is already limited by cardiovascular output).
  let dynamicTechnicality = profile.terrainTechnicality;
  if (dynamicTechnicality < 1) {
    const penalty = 1 - dynamicTechnicality;
    if (gradient < -0.05) {
      // Steep downhill: amplify technicality penalty (1.5x).
      dynamicTechnicality = Math.max(0.1, 1 - (penalty * 1.5));
    } else if (gradient > 0.10) {
      // Steep uphill: reduce technicality penalty (0.5x).
      dynamicTechnicality = Math.max(0.1, 1 - (penalty * 0.5));
    }
  }

  // Weather factor: Heat penalty. Optimal is <= 15C. ~1% speed loss per degree above 15C.
  let weatherFactor = 1;
  if (environment.temperatureC > 15) {
    weatherFactor = Math.max(0.7, 1 - (environment.temperatureC - 15) * 0.01);
  }

  // Rain changes terrain technicality dynamically.
  if (environment.isRaining) {
    dynamicTechnicality = Math.max(0.1, dynamicTechnicality - 0.1);
  }

  // Apply terrain difficulty, load penalty, hypoxia, fatigue, eccentric damage, and weather.
  const adjustedSpeedMs = Math.max(
    referenceSpeedMs * slopeFactor * dynamicTechnicality * loadFactor * hypoxiaFactor * fatigueFactor * eccentricDamageFactor * weatherFactor, 
    0.1
  );
  const segmentTimeSeconds = segmentDistanceM / adjustedSpeedMs;

  // Calculate energy expended based on Minetti's metabolic cost (J / kg / m).
  // Note: this represents gross metabolic cost.
  const energyJoules = cost * profile.bodyWeightKg * segmentDistanceM;
  const caloriesBurned = energyJoules / 4184; // 1 kcal = 4184 Joules

  return { timeSeconds: segmentTimeSeconds, caloriesBurned };
}
