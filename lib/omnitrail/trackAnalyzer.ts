import { getDistance } from 'geolib';
import { calculateSegmentTime } from './pacingEngine';
import type { GpxPoint, TrackStats } from './types';
import type { RunnerProfile, RunnerState } from './runnerTypes';

// Small elevation fluctuations are ignored so that GPS noise does not distort the gain/loss totals.
const ELEVATION_NOISE_THRESHOLD_METERS = 2;
// A tiny threshold is used after smoothing to keep the model close to common GPX analysis tools.
const ELEVATION_SMOOTHING_THRESHOLD_METERS = 0.02;
// A short moving-average window reduces the effect of tiny elevation jitter between consecutive points.
const ELEVATION_SMOOTHING_WINDOW = 11;

// Apply a simple moving average to reduce short-term elevation noise before calculating gain/loss.
function smoothElevations(elevations: number[], window: number): number[] {
  const smoothed: number[] = [];
  const half = Math.floor(window / 2);

  for (let index = 0; index < elevations.length; index += 1) {
    const start = Math.max(0, index - half);
    const end = Math.min(elevations.length - 1, index + half);
    const windowValues = elevations.slice(start, end + 1);
    const average = windowValues.reduce((sum, value) => sum + value, 0) / windowValues.length;
    smoothed.push(average);
  }

  return smoothed;
}

// Fast approximate distance squared (Euclidean on lat/lon) to find closest points quickly without trigonometry
function fastDistSq(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = lat1 - lat2;
  // Approximation: longitude distance shrinks with latitude, but for finding the local minimum, this is usually acceptable at small scales.
  // To be slightly more accurate without full Haversine, scale longitude by cos(lat).
  const latRad = (lat1 * Math.PI) / 180;
  const dLon = (lon1 - lon2) * Math.cos(latRad);
  return dLat * dLat + dLon * dLon;
}

// Map each aid station to the closest GPX point index efficiently
function mapAidStationsToTrack(points: GpxPoint[], aidStations: import('./types').AidStation[]): Map<number, import('./types').AidStation> {
  const aidStationMap = new Map<number, import('./types').AidStation>();
  
  aidStations.forEach(station => {
    let minDistanceSq = Infinity;
    let closestIndex = -1;
    
    // Use the fast euclidean distance squared for O(N) scan. This avoids expensive Haversine Math.sin/Math.cos calls.
    for (let i = 0; i < points.length; i++) {
      const point = points[i];
      const distSq = fastDistSq(station.lat, station.lon, point.lat, point.lon);
      if (distSq < minDistanceSq) {
        minDistanceSq = distSq;
        closestIndex = i;
      }
    }
    
    if (closestIndex !== -1) {
      aidStationMap.set(closestIndex, station);
    }
  });

  return aidStationMap;
}

export const defaultRunnerProfile: RunnerProfile = {
  bodyWeightKg: 70,
  baseGearWeightKg: 6,
  waterCapacityMl: 2000,
  terrainTechnicality: 0.9,
  referenceSpeedKmh: 10,
  targetCaloriesPerHour: 250,
  foodCapacityKcal: 2000,
  bmrKcalPerDay: 70 * 24, // Estimate: 24 kcal per kg per day
  aidStationPauseMinutes: 10,
  mealBreaks: [
    { timeOfDayHours: 13, durationMinutes: 45 }, // 13:00, 45 min
    { timeOfDayHours: 20, durationMinutes: 45 }  // 20:00, 45 min
  ]
};

export interface AnalysisOptions {
  startIndex?: number;
  initialState?: RunnerState;
  stopTimeOfDay?: number; // hour (0-23)
  stopDistanceMeters?: number; // cumulative distance at which to stop
  environment?: import('./runnerTypes').EnvironmentConditions;
  hourlyWeather?: import('./weatherClient').HourlyWeather[];
}

// Analyze a GPX track and estimate distance, elevation gain/loss, and an approximate running time.
export function analyzeTrack(
  points: GpxPoint[], 
  profile: RunnerProfile = defaultRunnerProfile,
  aidStations: import('./types').AidStation[] = [],
  options: AnalysisOptions = {}
): TrackStats & { resumeState?: RunnerState; resumeIndex?: number; completed?: boolean } {
  let totalDistanceMeters = 0;
  let totalElevationGain = 0;
  let totalElevationLoss = 0;
  let totalTimeSeconds = 0;

  const aidStationResults: import('./types').AidStationResult[] = [];
  const warnings: import('./types').TrackWarning[] = [];

  // Extracted logic: Map each aid station to the closest GPX point index efficiently
  const aidStationMap = mapAidStationsToTrack(points, aidStations);

  const state: RunnerState = options.initialState ? { ...options.initialState } : {
    currentWaterMl: profile.waterCapacityMl,
    currentFoodKcal: profile.foodCapacityKcal || 2000,
    cumulativeDistanceM: 0,
    cumulativeElevationGainM: 0,
    cumulativeElevationLossM: 0,
    cumulativeTimeSec: 0,
    cumulativeCaloriesBurned: 0,
    lastWaterStationTimeHours: 0,
    lastFoodStationTimeHours: 0,
    hasActiveWaterWarning: false,
    hasActiveFoodWarning: false
  };

  const elevations = points.map((point) => point.ele);
  const useSmoothing = points.length >= ELEVATION_SMOOTHING_WINDOW;
  const smoothedElevations = useSmoothing
    ? smoothElevations(elevations, ELEVATION_SMOOTHING_WINDOW)
    : elevations;
  const threshold = useSmoothing
    ? ELEVATION_SMOOTHING_THRESHOLD_METERS
    : ELEVATION_NOISE_THRESHOLD_METERS;

  // Walk the track point by point to compute each segment contribution.
  const startIndex = options.startIndex || 1;
  let stoppedEarly = false;
  let stoppedIndex = startIndex;

  for (let index = startIndex; index < points.length; index += 1) {
    // Check stop condition (time)
    if (options.stopTimeOfDay !== undefined && profile.raceStartTime) {
      const estimatedArrival = new Date(profile.raceStartTime.getTime() + state.cumulativeTimeSec * 1000);
      if (estimatedArrival.getHours() >= options.stopTimeOfDay) {
        stoppedEarly = true;
        stoppedIndex = index;
        break;
      }
    }

    // Check stop condition (distance)
    if (options.stopDistanceMeters !== undefined && state.cumulativeDistanceM >= options.stopDistanceMeters) {
      stoppedEarly = true;
      stoppedIndex = index;
      break;
    }

    const previousPoint = points[index - 1];
    const currentPoint = points[index];

    const segmentDistance = getDistance(
      { latitude: previousPoint.lat, longitude: previousPoint.lon },
      { latitude: currentPoint.lat, longitude: currentPoint.lon },
    );
    totalDistanceMeters += segmentDistance;
    state.cumulativeDistanceM += segmentDistance;

    let gain = 0;
    const elevationDelta = smoothedElevations[index] - smoothedElevations[index - 1];
    if (elevationDelta > threshold) {
      gain = useSmoothing ? elevationDelta - threshold : elevationDelta;
      totalElevationGain += gain;
      state.cumulativeElevationGainM += gain;
    } else if (elevationDelta < -threshold) {
      const loss = useSmoothing ? Math.abs(elevationDelta) - threshold : Math.abs(elevationDelta);
      totalElevationLoss += loss;
      state.cumulativeElevationLossM += loss;
    }

    // Environment conditions from options or fallback to default
    let environment = options.environment || { temperatureC: 20, isRaining: false };
    
    // If real weather data is provided, use it based on current ETA
    if (options.hourlyWeather && options.hourlyWeather.length > 0 && profile.raceStartTime) {
      const currentEtaSec = Math.floor(profile.raceStartTime.getTime() / 1000) + state.cumulativeTimeSec;
      // Find the closest hourly weather data (simple linear search is fine for 72 hours)
      let closestWeather = options.hourlyWeather[0];
      let minDiff = Math.abs(currentEtaSec - closestWeather.timestampSec);
      
      for (const hw of options.hourlyWeather) {
        const diff = Math.abs(currentEtaSec - hw.timestampSec);
        if (diff < minDiff) {
          minDiff = diff;
          closestWeather = hw;
        }
      }
      environment = { temperatureC: closestWeather.temperatureC, isRaining: closestWeather.isRaining };
    }

    const { timeSeconds, caloriesBurned } = calculateSegmentTime(
      segmentDistance, 
      elevationDelta, 
      smoothedElevations[index], // currentAltitudeM
      profile, 
      state,
      environment
    );
    state.cumulativeTimeSec += timeSeconds;
    state.cumulativeCaloriesBurned += caloriesBurned;
    totalTimeSeconds += timeSeconds;

    // Check if we crossed a meal break during this segment
    if (profile.raceStartTime && profile.mealBreaks && profile.mealBreaks.length > 0) {
      const prevEta = new Date(profile.raceStartTime.getTime() + (state.cumulativeTimeSec - timeSeconds) * 1000);
      const currentEta = new Date(profile.raceStartTime.getTime() + state.cumulativeTimeSec * 1000);
      
      for (const meal of profile.mealBreaks) {
        // Construct the meal time for the 'current' day
        const mealTime = new Date(currentEta);
        mealTime.setHours(Math.floor(meal.timeOfDayHours), (meal.timeOfDayHours % 1) * 60, 0, 0);
        
        // If the meal time falls exactly between our previous ETA and our new ETA, we crossed it!
        if (prevEta < mealTime && currentEta >= mealTime) {
          const pauseSec = meal.durationMinutes * 60;
          state.cumulativeTimeSec += pauseSec;
          totalTimeSeconds += pauseSec;
        }
      }
    }

    // Water consumption based on time and heat. (Base 500ml/h, up to ~1L/h at 30C)
    const baseWaterPerHourMl = 500;
    const heatWaterPenaltyPerHour = environment.temperatureC > 15 ? (environment.temperatureC - 15) * 33.33 : 0;
    const waterLost = (timeSeconds / 3600) * (baseWaterPerHourMl + heatWaterPenaltyPerHour);
    state.currentWaterMl -= waterLost; // Allow negative to detect deficits

    // Food consumption
    const foodLost = (timeSeconds / 3600) * (profile.targetCaloriesPerHour || 250);
    state.currentFoodKcal -= foodLost;

    // Check for critical deficits
    if (state.currentWaterMl < -500 && !state.hasActiveWaterWarning) {
      warnings.push({
        type: 'WATER',
        distanceMeters: state.cumulativeDistanceM,
        message: `Déficit d'eau critique (> 500ml) atteint au KM ${(state.cumulativeDistanceM / 1000).toFixed(1)}`
      });
      state.hasActiveWaterWarning = true;
    }

    if (state.currentFoodKcal < -250 && !state.hasActiveFoodWarning) {
      warnings.push({
        type: 'FOOD',
        distanceMeters: state.cumulativeDistanceM,
        message: `Déficit calorique critique atteint au KM ${(state.cumulativeDistanceM / 1000).toFixed(1)} (Stock épuisé depuis 1h)`
      });
      state.hasActiveFoodWarning = true;
    }

    // Process aid station if we've reached one
    if (aidStationMap.has(index)) {
      const station = aidStationMap.get(index)!;
      
      // Deduplication: if we just passed an aid station of the SAME type less than 500m ago, skip this one
      let isDuplicate = false;
      for (let i = aidStationResults.length - 1; i >= 0; i--) {
        const prevResult = aidStationResults[i];
        if (state.cumulativeDistanceM - prevResult.distanceFromStartM > 500) {
          break; // Stop looking back
        }
        if (prevResult.station.type === station.type) {
          isDuplicate = true;
          break;
        }
      }

      if (isDuplicate) continue;

      const timeFromStartHours = state.cumulativeTimeSec / 3600;

      let timeFromPreviousWaterHours;
      let waterNeededFromPreviousWaterMl;
      let timeFromPreviousFoodHours;
      let targetCaloriesFromPreviousFood;
      
      let didStop = false;

      if (station.hasWater) {
        timeFromPreviousWaterHours = timeFromStartHours - (state.lastWaterStationTimeHours || 0);
        waterNeededFromPreviousWaterMl = (profile.waterCapacityMl || 1000) - state.currentWaterMl;

        // Calculate optimized water needed to reach the next water station
        let nextWaterStationDistM = Infinity;
        const currentDistM = state.cumulativeDistanceM;
        for (const st of aidStations) {
          if (st.id !== station.id && st.hasWater && st.distanceAlongTrackM !== undefined && st.distanceAlongTrackM > currentDistM) {
            const dist = st.distanceAlongTrackM - currentDistM;
            if (dist < nextWaterStationDistM) {
              nextWaterStationDistM = dist;
            }
          }
        }

        // Calculate total track distance
        let totalTrackDistance = 0;
        for (let i = 1; i < points.length; i++) {
          totalTrackDistance += getDistance(points[i - 1], points[i]);
        }

        const distToNextM = nextWaterStationDistM !== Infinity ? nextWaterStationDistM : Math.max(0, totalTrackDistance - currentDistM);
        const estSpeedKmh = Math.max(2, profile.referenceSpeedKmh * 0.75); // average speed factor (e.g. 7.5 km/h)
        const estTimeHours = distToNextM / 1000 / estSpeedKmh;

        const baseWaterPerHourMl = 500;
        const heatWaterPenaltyPerHour = environment.temperatureC > 15 ? (environment.temperatureC - 15) * 33.33 : 0;
        const hourlyRate = baseWaterPerHourMl + heatWaterPenaltyPerHour;
        const waterNeededMl = estTimeHours * hourlyRate;

        // Target: water needed + 300mL safety buffer
        const waterCapacity = profile.waterCapacityMl || 1000;
        const targetWaterMl = Math.min(waterCapacity, Math.max(500, Math.ceil(waterNeededMl + 300)));

        // Refill only if current water is below the optimized targetWaterMl
        if (state.currentWaterMl < targetWaterMl) {
          state.currentWaterMl = targetWaterMl;
          state.lastWaterStationTimeHours = timeFromStartHours;
          state.hasActiveWaterWarning = false;
          didStop = true;
        }
      }
      
      if (station.hasFood) {
        timeFromPreviousFoodHours = timeFromStartHours - (state.lastFoodStationTimeHours || 0);
        targetCaloriesFromPreviousFood = timeFromPreviousFoodHours * (profile.targetCaloriesPerHour || 250);

        if (!station.isMealOnly) {
          state.lastFoodStationTimeHours = timeFromStartHours;
          state.currentFoodKcal = profile.foodCapacityKcal || 2000; // Restock food
          state.hasActiveFoodWarning = false;
        }
        didStop = true;
      }

      // Add a pause ONLY if we actually stopped for a refill or food
      if (didStop && profile.aidStationPauseMinutes) {
        const pauseSec = profile.aidStationPauseMinutes * 60;
        state.cumulativeTimeSec += pauseSec;
        totalTimeSeconds += pauseSec;
      }

      let estimatedArrival: Date | undefined;
      if (profile.raceStartTime) {
        estimatedArrival = new Date(profile.raceStartTime.getTime() + state.cumulativeTimeSec * 1000);
      }

      aidStationResults.push({
        station,
        distanceFromStartM: state.cumulativeDistanceM,
        timeFromStartHours,
        timeFromPreviousWaterHours,
        waterNeededFromPreviousWaterMl,
        timeFromPreviousFoodHours,
        targetCaloriesFromPreviousFood,
        estimatedArrival,
      });
    }
  }

  return {
    totalDistanceMeters,
    totalElevationGain,
    totalElevationLoss,
    estimatedTimeHours: totalTimeSeconds / 3600,
    aidStationResults,
    warnings,
    resumeState: stoppedEarly ? state : undefined,
    resumeIndex: stoppedEarly ? stoppedIndex : undefined,
    completed: !stoppedEarly
  };
}
