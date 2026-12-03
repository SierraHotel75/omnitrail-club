import type { GpxPoint } from './types';

// Parse a GPX string into a simple list of track points with latitude, longitude and elevation.
export function parseGpxContent(content: string): GpxPoint[] {
  // Match each <trkpt> block and extract its coordinates and optional elevation.
  const trkptRegex = /<trkpt[^>]*lat="([^"]+)"[^>]*lon="([^"]+)"[^>]*>([\s\S]*?)<\/trkpt>/g;
  const points: GpxPoint[] = [];

  let match: RegExpExecArray | null;
  while ((match = trkptRegex.exec(content)) !== null) {
    const [, lat, lon, inner] = match;
    const eleMatch = inner.match(/<ele>([^<]+)<\/ele>/);

    points.push({
      lat: Number(lat),
      lon: Number(lon),
      // Fall back to 0 when the GPX point does not contain an elevation value.
      ele: eleMatch ? Number(eleMatch[1]) : 0,
    });
  }

  return points;
}
