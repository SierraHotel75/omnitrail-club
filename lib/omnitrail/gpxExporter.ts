import type { GpxPoint } from './types';

/**
 * Exports an array of GPX points back to a valid GPX 1.1 string.
 */
export function exportGpx(points: GpxPoint[], metadataName: string, waypoints: { lat: number, lon: number, name: string }[] = []): string {
  let xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="OmniTrail" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${metadataName}</name>
  </metadata>
`;

  for (const wpt of waypoints) {
    xml += `  <wpt lat="${wpt.lat.toFixed(6)}" lon="${wpt.lon.toFixed(6)}">
    <name>${wpt.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</name>
  </wpt>\n`;
  }

  xml += `  <trk>
    <name>${metadataName}</name>
    <trkseg>
`;

  for (const point of points) {
    xml += `      <trkpt lat="${point.lat.toFixed(6)}" lon="${point.lon.toFixed(6)}">
        <ele>${point.ele.toFixed(2)}</ele>
      </trkpt>\n`;
  }

  xml += `    </trkseg>
  </trk>
</gpx>`;

  return xml;
}
