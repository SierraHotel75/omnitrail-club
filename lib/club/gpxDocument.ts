import { parseGpxContent } from '../omnitrail/gpxParser';
import type { GpxPoint } from '../omnitrail/types';
import { downloadTelegramFile } from './telegram-file';

// A field GPX is a few hundred KB at most; refuse anything that would take a
// long download or a huge parsing pass on a serverless function.
export const MAX_GPX_BYTES = 2 * 1024 * 1024;

export type OrganizerGpx = {
  content: string;
  points: GpxPoint[];
};

export type OrganizerGpxDeps = {
  fetch?: typeof fetch;
  token?: string;
};

export class OrganizerGpxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrganizerGpxError';
  }
}

function isFinitePoint(point: GpxPoint): boolean {
  return Number.isFinite(point.lat) && Number.isFinite(point.lon);
}

// Downloads the organizer's document and reads its track points. The raw file
// is kept as-is: it is the GPX the members will download.
export async function downloadOrganizerGpx(
  fileId: string,
  deps: OrganizerGpxDeps = {},
): Promise<OrganizerGpx> {
  const bytes = await downloadTelegramFile(fileId, {
    fetch: deps.fetch,
    token: deps.token,
    maxBytes: MAX_GPX_BYTES,
  });
  const content = new TextDecoder().decode(bytes);
  const points = parseGpxContent(content);

  if (points.length < 2 || !points.every(isFinitePoint)) {
    throw new OrganizerGpxError('Le fichier GPX ne contient pas assez de points.');
  }

  return { content, points };
}
