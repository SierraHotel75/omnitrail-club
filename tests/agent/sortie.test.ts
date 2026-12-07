import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import sortie from '../../agent/channels/sortie';
import { setDepsForTests, type ClubDeps } from '../../lib/club/deps';
import { LOOP_OF } from '../../lib/club/pace';
import type { GroupPace, LoopPlan, OutingPlan } from '../../lib/club/planner';
import { markLatestOuting, resetStoreForTests, savePlan } from '../../lib/club/store';
import type { GroupId } from '../../lib/club/types';

const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="OmniTrail">
  <trk><trkseg>
    <trkpt lat="49.170000" lon="2.470000"><ele>50.00</ele></trkpt>
    <trkpt lat="49.175000" lon="2.475000"><ele>55.00</ele></trkpt>
  </trkseg></trk>
</gpx>`;

function loop(): LoopPlan {
  return {
    loop: 'main',
    targetKm: 10,
    actualKm: 10.2,
    elevationGainM: 120,
    waterPoints: [],
    longestDryKm: 4.2,
    gpx,
    seed: 2,
  };
}

function group(id: GroupId): GroupPace {
  return {
    group: id,
    loop: LOOP_OF[id],
    durationHours: 1.26,
    finishTime: '10:16',
    supplies: {
      waterTotalMl: 1000,
      waterCarryMl: 500,
      foodKcal: 315,
      gels: 4,
      ratePerHourMl: 500,
    },
  };
}

function plan(): OutingPlan {
  return {
    id: 'plan-1',
    station: {
      id: 'stop_area:SNCF:87686006',
      name: 'Chantilly-Gouvieux',
      lat: 49.17,
      lon: 2.47,
    },
    date: '2026-12-13T09:00',
    maxTempC: 18,
    weatherNote: null,
    loops: [loop()],
    groups: [group('easy')],
  };
}

type HttpRoute = { method: string; path: string; handler: (request: Request, args: never) => Promise<Response> };

function route(path: string): HttpRoute {
  const found = sortie.routes.find(
    (candidate) => 'method' in candidate && candidate.method === 'GET' && candidate.path === path,
  );
  if (!found) throw new Error(`route ${path} not found`);
  return found as unknown as HttpRoute;
}

function call(path: string, params: Record<string, string>): Promise<Response> {
  return route(path).handler(new Request(`http://localhost${path}`), { params } as never);
}

function stubDeps(): ClubDeps {
  return {
    planner: {} as never,
    transit: {
      findStations: async () => [],
      checkJourney: async () => ({
        status: 'ok',
        departure: '2026-12-13T06:30',
        arrival: '2026-12-13T07:10',
        disruptions: [],
        boardings: [{ stationName: 'Paris Gare du Nord', departure: '06:35' }],
      }),
      returnTrains: async () => [
        { departure: '2026-12-13T16:05', arrival: '2026-12-13T16:45' },
      ],
      nearestStation: async () => null,
    },
    weather: {} as never,
    pacers: {} as never,
  };
}

beforeEach(() => {
  resetStoreForTests();
});

afterEach(() => {
  setDepsForTests(null);
  resetStoreForTests();
});

describe('sortie channel', () => {
  it('declares the page and GPX routes', () => {
    expect(sortie.routes.map((candidate) => candidate.path)).toEqual([
      '/eve/v1/sortie/:id',
      '/eve/v1/sortie/:id/gpx/:loop',
    ]);
  });

  it('returns a French 404 page for an unknown plan id', async () => {
    const response = await call('/eve/v1/sortie/:id', { id: 'inconnu' });

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(await response.text()).toContain('Sortie introuvable');
  });

  it('serves the HTML page for a saved plan', async () => {
    setDepsForTests(stubDeps());
    await savePlan(plan());

    const response = await call('/eve/v1/sortie/:id', { id: 'plan-1' });
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain('Chantilly-Gouvieux');
    expect(html).toContain('Easy');
    expect(html).toContain('16 h 05');
  });

  it('points an outdated page to the outing republished the same day', async () => {
    setDepsForTests(stubDeps());
    await savePlan(plan());
    await savePlan({ ...plan(), id: 'plan-2', date: '2026-12-13T09:30' });
    await markLatestOuting({ ...plan(), id: 'plan-2', date: '2026-12-13T09:30' });

    const old = await (await call('/eve/v1/sortie/:id', { id: 'plan-1' })).text();
    const current = await (await call('/eve/v1/sortie/:id', { id: 'plan-2' })).text();

    expect(old).toContain('Cette sortie a été modifiée');
    expect(old).toContain('href="/eve/v1/sortie/plan-2"');
    expect(current).not.toContain('Cette sortie a été modifiée');
  });

  it('serves a GPX attachment for a known loop', async () => {
    await savePlan(plan());

    const response = await call('/eve/v1/sortie/:id/gpx/:loop', {
      id: 'plan-1',
      loop: 'main',
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/gpx+xml');
    expect(response.headers.get('content-disposition')).toContain('omnitrail-main.gpx');
    expect(await response.text()).toContain('<trkpt');
  });

  it('rejects an unknown loop with a 404 page', async () => {
    await savePlan(plan());

    const response = await call('/eve/v1/sortie/:id/gpx/:loop', {
      id: 'plan-1',
      loop: 'discovery',
    });

    expect(response.status).toBe(404);
    expect(await response.text()).toContain('Sortie introuvable');
  });

  it('returns 404 for a GPX request on an unknown plan', async () => {
    const response = await call('/eve/v1/sortie/:id/gpx/:loop', {
      id: 'inconnu',
      loop: 'main',
    });

    expect(response.status).toBe(404);
  });
});
