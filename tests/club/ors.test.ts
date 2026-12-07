import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateRoundTrip } from '../../lib/club/ors';
import { ClubError } from '../../lib/club/types';

const fixturePath = fileURLToPath(new URL('../fixtures/ors-roundtrip.json', import.meta.url));
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const coords = fixture.features[0].geometry.coordinates as number[][];

const START = { lat: 49.19, lon: 2.47 };

type CapturedRequest = { url: string; init: RequestInit };

function stubFetch(response: Response) {
  const captured: { current?: CapturedRequest } = {};
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    captured.current = { url: String(input), init: init ?? {} };
    return response;
  }) as typeof fetch;
  return { fetchFn, captured };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('generateRoundTrip', () => {
  it('builds the ORS request', async () => {
    const { fetchFn, captured } = stubFetch(jsonResponse(fixture));

    await generateRoundTrip({ start: START, lengthKm: 12, seed: 2, apiKey: 'test-key', fetchFn });

    expect(captured.current?.url).toBe(
      'https://api.heigit.org/openrouteservice/v2/directions/foot-hiking/geojson',
    );
    expect(captured.current?.init.method).toBe('POST');
    expect(new Headers(captured.current?.init.headers).get('Authorization')).toBe('test-key');

    const body = JSON.parse(String(captured.current?.init.body));
    expect(body.options.round_trip).toEqual({ length: 12000, points: 3, seed: 2 });
    expect(body.extra_info).toEqual(['waytype']);
    expect(body.coordinates).toEqual([[START.lon, START.lat]]);
  });

  it('maps GeoJSON coords to GpxPoint', async () => {
    const { fetchFn } = stubFetch(jsonResponse(fixture));

    const { points, trailShare } = await generateRoundTrip({
      start: START,
      lengthKm: 12,
      seed: 1,
      apiKey: 'test-key',
      fetchFn,
    });

    expect(points).toHaveLength(coords.length);
    expect(points[0]).toEqual({ lat: coords[0][1], lon: coords[0][0], ele: coords[0][2] });
    expect(points[coords.length - 1]).toEqual({
      lat: coords[coords.length - 1][1],
      lon: coords[coords.length - 1][0],
      ele: coords[coords.length - 1][2],
    });
    // The fixture has no extras: no known trail distance.
    expect(trailShare).toBe(0);
  });

  it('reads the trail share from the waytype summary', async () => {
    const withTrails = {
      ...fixture,
      features: [
        {
          ...fixture.features[0],
          properties: {
            extras: {
              waytype: {
                summary: [
                  { value: 3, distance: 4000, amount: 40 }, // Road
                  { value: 4, distance: 2500, amount: 25 }, // Path
                  { value: 5, distance: 2000, amount: 20 }, // Track
                  { value: 7, distance: 1500, amount: 15 }, // Footway
                ],
              },
            },
          },
        },
      ],
    };
    const { fetchFn } = stubFetch(jsonResponse(withTrails));

    const { trailShare } = await generateRoundTrip({
      start: START,
      lengthKm: 12,
      seed: 1,
      apiKey: 'test-key',
      fetchFn,
    });

    expect(trailShare).toBeCloseTo(0.6);
  });

  it('throws ClubError code ORS_HTTP on non-2xx', async () => {
    const { fetchFn } = stubFetch(new Response('rate limited', { status: 429 }));

    const error = await generateRoundTrip({
      start: START,
      lengthKm: 12,
      seed: 1,
      apiKey: 'test-key',
      fetchFn,
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('ORS_HTTP');
    expect((error as ClubError).message).toContain('429');
  });
});
