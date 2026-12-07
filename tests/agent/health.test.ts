import { afterEach, describe, expect, it } from 'vitest';
import health from '../../agent/channels/health';
import { setDepsForTests, type ClubDeps } from '../../lib/club/deps';

type HttpRoute = {
  method: string;
  path: string;
  handler: (request: Request, args: never) => Promise<Response>;
};

function route(path: string): HttpRoute {
  const found = health.routes.find(
    (candidate) => 'method' in candidate && candidate.method === 'GET' && candidate.path === path,
  );
  if (!found) throw new Error(`route ${path} not found`);
  return found as unknown as HttpRoute;
}

function call(): Promise<Response> {
  return route('/eve/v1/canary/health').handler(
    new Request('http://localhost/eve/v1/canary/health'),
    {} as never,
  );
}

function deps(findStations: ClubDeps['transit']['findStations']): ClubDeps {
  return {
    planner: {} as never,
    transit: {
      findStations,
      checkJourney: async () => ({ status: 'ok', disruptions: [], boardings: [] }),
      nearestStation: async () => null,
    },
    weather: {} as never,
    pacers: {} as never,
  };
}

afterEach(() => {
  setDepsForTests(null);
});

describe('health channel', () => {
  it('declares the /eve/v1/canary/health route', () => {
    expect(health.routes.map((candidate) => candidate.path)).toEqual(['/eve/v1/canary/health']);
  });

  it('returns 200 and a cacheable-free JSON when the index answers', async () => {
    setDepsForTests(
      deps(async () => [
        { id: 'stop_area:SNCF:87686006', name: 'Chantilly-Gouvieux', lat: 49.17, lon: 2.47 },
      ]),
    );

    const response = await call();
    const body = (await response.json()) as { ok: boolean; ms: number; detail?: string };

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(body.ok).toBe(true);
    expect(body.ms).toBeGreaterThanOrEqual(0);
    expect(body.detail).toContain('Chantilly');
  });

  it('returns 503 when the transit index is unavailable', async () => {
    setDepsForTests(
      deps(async () => {
        throw new Error('index absent');
      }),
    );

    const response = await call();
    const body = (await response.json()) as { ok: boolean; detail?: string };

    expect(response.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(body.detail).toBe('index absent');
  });
});
