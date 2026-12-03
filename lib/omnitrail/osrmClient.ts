import type { GpxPoint } from './types';

export interface RouteInfo {
  distanceMeters: number;
  durationSeconds: number;
  points: GpxPoint[];
}

/**
 * Fetches a pedestrian route between two points using the OSRM public API.
 */
export async function fetchPedestrianRoute(start: { lat: number; lon: number; ele?: number }, end: { lat: number; lon: number; ele?: number }): Promise<RouteInfo> {
  const url = `https://router.project-osrm.org/route/v1/foot/${start.lon},${start.lat};${end.lon},${end.lat}?overview=full&geometries=geojson`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3000);

  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'OmniTrail - Web/1.0 - https://github.com/omni-trail'
      },
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(`OSRM API error: ${response.statusText}`);
    }

    const data = await response.json();

  if (data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
    throw new Error(`OSRM routing failed: ${data.code}`);
  }

  const route = data.routes[0];
  const coordinates = route.geometry.coordinates as [number, number][];

  // We need to map [lon, lat] to GpxPoint {lat, lon, ele}.
  // Since OSRM public API does not return elevation, we'll interpolate between start.ele and end.ele.
  const startEle = start.ele || end.ele || 0;
  const endEle = end.ele || startEle; // fallback to flat if end has no elevation
  const totalSteps = Math.max(1, coordinates.length - 1);

  const points: GpxPoint[] = coordinates.map((coord, index) => {
    // coord is [lon, lat]
    const lon = coord[0];
    const lat = coord[1];
    const ele = startEle + ((endEle - startEle) * (index / totalSteps));
    return { lat, lon, ele };
  });

    return {
      distanceMeters: route.distance,
      durationSeconds: route.duration,
      points
    };
  } catch (err: any) {
    clearTimeout(timeoutId);
    throw err;
  }
}
