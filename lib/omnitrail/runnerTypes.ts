// User-specific running profile used to estimate effort and pace on a GPX route.
export interface RunnerProfile {
  bodyWeightKg: number;
  baseGearWeightKg: number;
  waterCapacityMl: number;
  foodCapacityKcal?: number;
  terrainTechnicality: number;
  referenceSpeedKmh: number;
  // Nutrition guidelines (stubbed for now, waiting for user input)
  targetCaloriesPerHour?: number;
  bmrKcalPerDay?: number;
  // Timing & Pauses
  raceStartTime?: Date;
  aidStationPauseMinutes?: number;
  mealBreaks?: { timeOfDayHours: number; durationMinutes: number }[];
  // Physics
  enduranceIndex?: number; // Riegel fatigue exponent (default: 0.15)
}

// Runtime state accumulated while simulating the route segment by segment.
export interface RunnerState {
  currentWaterMl: number;
  currentFoodKcal: number;
  cumulativeDistanceM: number;
  cumulativeElevationGainM: number;
  cumulativeElevationLossM: number;
  cumulativeTimeSec: number;
  cumulativeCaloriesBurned: number;
  lastWaterStationTimeHours?: number;
  lastFoodStationTimeHours?: number;
  hasActiveWaterWarning?: boolean;
  hasActiveFoodWarning?: boolean;
}

// Environmental conditions for a specific segment. Stubbed for now.
export interface EnvironmentConditions {
  temperatureC: number;
  isRaining: boolean;
}
