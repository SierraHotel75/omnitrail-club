import type { TrackStats, AidStationResult, TrackWarning } from './types';

export interface RoadbookSegment {
  startKm: number;
  endKm: number;
  potableWaterPoints: AidStationResult[];
  foodPoints: AidStationResult[];
  streams: { name: string; count: number; firstKm: number; lastKm: number }[];
  warnings: TrackWarning[];
  waterNeededMl: number;
  caloriesBurnedKcal: number;
}

export function generateSegmentedRoadbook(stats: TrackStats, segmentLengthKm: number = 10): RoadbookSegment[] {
  const segments: RoadbookSegment[] = [];
  const maxDistanceKm = stats.totalDistanceMeters / 1000;
  
  for (let start = 0; start < maxDistanceKm; start += segmentLengthKm) {
    const end = Math.min(start + segmentLengthKm, maxDistanceKm);
    segments.push({
      startKm: start,
      endKm: end,
      potableWaterPoints: [],
      foodPoints: [],
      streams: [],
      warnings: [],
      waterNeededMl: 0,
      caloriesBurnedKcal: 0,
    });
  }

  // Assign warnings to segments
  if (stats.warnings) {
    for (const w of stats.warnings) {
      const km = w.distanceMeters / 1000;
      const segIndex = Math.min(Math.floor(km / segmentLengthKm), segments.length - 1);
      segments[segIndex].warnings.push(w);
    }
  }

  // Aggregate aid stations
  if (stats.aidStationResults) {
    for (const res of stats.aidStationResults) {
      const km = res.distanceFromStartM / 1000;
      const segIndex = Math.min(Math.floor(km / segmentLengthKm), segments.length - 1);
      const segment = segments[segIndex];

      if (res.station.hasFood) {
        segment.foodPoints.push(res);
      }

      if (res.station.hasWater) {
        if (res.station.type.includes("Cours d'eau") || res.station.type.includes("Source")) {
          // It's a stream/source
          const streamName = res.station.name === "Cours d'eau (filtrer)" ? "Ruisseau sans nom" : res.station.name;
          const existing = segment.streams.find(s => s.name === streamName);
          if (existing) {
            existing.count += 1;
            existing.lastKm = km;
          } else {
            segment.streams.push({
              name: streamName,
              count: 1,
              firstKm: km,
              lastKm: km
            });
          }
        } else {
          // It's 100% potable water (Cemetery, Fountain, Shop, Hut)
          segment.potableWaterPoints.push(res);
        }
      }
    }
  }

  // Try to sum up calories and water if needed, though they are cumulative.
  // Actually, waterNeededFromPreviousWaterMl and targetCaloriesFromPreviousFood are discrete at the restock point.
  // We can just sum them up for the segment based on the restocks that happened within it.
  
  if (stats.aidStationResults) {
    for (const res of stats.aidStationResults) {
      const km = res.distanceFromStartM / 1000;
      const segIndex = Math.min(Math.floor(km / segmentLengthKm), segments.length - 1);
      
      if (res.waterNeededFromPreviousWaterMl) {
        segments[segIndex].waterNeededMl += res.waterNeededFromPreviousWaterMl;
      }
      if (res.targetCaloriesFromPreviousFood) {
        segments[segIndex].caloriesBurnedKcal += res.targetCaloriesFromPreviousFood;
      }
    }
  }

  return segments;
}
