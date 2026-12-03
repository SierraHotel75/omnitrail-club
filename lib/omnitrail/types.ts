// A single GPS point extracted from a GPX track.
export interface GpxPoint {
  lat: number;
  lon: number;
  ele: number;
}

export interface AidStation {
  id: string;
  name: string;
  lat: number;
  lon: number;
  type: string;
  distanceFromTrackM: number; // For detours
  hasWater: boolean;
  hasFood: boolean;
  isMealOnly?: boolean;
  openingHours?: string;
  distanceAlongTrackM?: number; // Position along the track in meters
}

export interface AidStationResult {
  station: AidStation;
  distanceFromStartM: number;
  timeFromStartHours: number;
  timeFromPreviousWaterHours?: number;
  timeFromPreviousFoodHours?: number;
  targetCaloriesFromPreviousFood?: number;
  waterNeededFromPreviousWaterMl?: number;
  estimatedArrival?: Date;
}

export interface TrackWarning {
  type: 'WATER' | 'FOOD';
  distanceMeters: number;
  message: string;
}

// Aggregated results produced after analyzing a GPX track.
export interface TrackStats {
  totalDistanceMeters: number;
  totalElevationGain: number;
  totalElevationLoss: number;
  estimatedTimeHours: number;
  aidStationResults?: AidStationResult[];
  warnings?: TrackWarning[];
}
