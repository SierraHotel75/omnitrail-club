import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPOIsAround } from '../../lib/omnitrail/osmClient';

const CENTER = { lat: 49.18, lon: 2.46 };
const RADIUS_METERS = 500;

const WATER_ELEMENT = {
  type: 'node',
  id: 1,
  lat: 49.18,
  lon: 2.46,
  tags: { amenity: 'drinking_water' },
};

const KUMI_ERROR_PAGE =
  '<!DOCTYPE html><html><body>Error: runtime error: Query timed out in "query" at line 3 after 90 seconds.</body></html>';

function jsonResponse(body: unknown): Response {
  const text = JSON.stringify(body);
  return {
    ok: true,
    status: 200,
    text: async () => text,
    json: async () => JSON.parse(text),
  } as unknown as Response;
}

function htmlResponse(body: string): Response {
  return {
    ok: true,
    status: 200,
    text: async () => body,
    json: async () => {
      throw new SyntaxError('Unexpected token < in JSON at position 0');
    },
  } as unknown as Response;
}

function errorResponse(status: number): Response {
  return {
    ok: false,
    status,
    text: async () => `Error ${status}`,
    json: async () => {
      throw new Error(`HTTP ${status}`);
    },
  } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('executeOverpassQuery via fetchPOIsAround', () => {
  it('skips a 502 server and an HTML error page, then uses the next valid server', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errorResponse(502))
      .mockResolvedValueOnce(htmlResponse(KUMI_ERROR_PAGE))
      .mockResolvedValueOnce(jsonResponse({ elements: [WATER_ELEMENT] }));
    vi.stubGlobal('fetch', fetchMock);

    const stations = await fetchPOIsAround(CENTER, RADIUS_METERS);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(stations).toHaveLength(1);
    expect(stations[0]).toMatchObject({
      id: 'node/1',
      lat: 49.18,
      lon: 2.46,
      type: 'Eau potable',
      hasWater: true,
    });
  });

  it('tries every server and rejects when none returns a usable JSON body', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(errorResponse(502));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchPOIsAround(CENTER, RADIUS_METERS)).rejects.toThrow();
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
