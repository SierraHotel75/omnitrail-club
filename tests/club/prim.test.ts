import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { realTransitDeps } from '../../lib/club/deps';
import { buildTransitIndex } from '../../lib/club/gtfs-index';
import { fetchStationDisruptions } from '../../lib/club/prim';
import { ClubError } from '../../lib/club/types';

const gtfsDir = fileURLToPath(new URL('../fixtures/gtfs-mini', import.meta.url));

const fixture = {
  disruptions: [
    {
      id: 'd-elev',
      status: 'active',
      tags: ['Ascenseur'],
      severity: { effect: 'SIGNIFICANT_DELAYS' },
      application_periods: [{ begin: '20261205T060000', end: '20261205T120000' }],
      messages: [
        { text: 'Ascenseur hors service', channel: { types: ['title'] } },
      ],
    },
    {
      id: 'd-works',
      status: 'future',
      tags: ['Travaux'],
      severity: { effect: 'SIGNIFICANT_DELAYS' },
      application_periods: [{ begin: '20261205T070000', end: '20261205T090000' }],
      messages: [
        { text: 'Travaux lignes H et K', channel: { types: ['title'] } },
        { text: 'Un détail', channel: { types: ['body'] } },
      ],
    },
    {
      id: 'd-tomorrow',
      status: 'future',
      tags: [],
      severity: { effect: 'SIGNIFICANT_DELAYS' },
      application_periods: [{ begin: '20261206T000000', end: '20261206T030000' }],
      messages: [{ text: 'Incident demain', channel: { types: ['title'] } }],
    },
    {
      id: 'd-works-dup',
      status: 'future',
      tags: ['Travaux'],
      severity: { effect: 'SIGNIFICANT_DELAYS' },
      application_periods: [{ begin: '20261205T080000', end: '20261205T083000' }],
      messages: [{ text: 'Travaux lignes H et K', channel: { types: ['title'] } }],
    },
    {
      id: 'd-bus',
      status: 'active',
      tags: [],
      application_periods: [{ begin: '20261205T070000', end: '20261205T090000' }],
      messages: [{ text: 'Bus de Noël', channel: { types: ['title'] } }],
    },
  ],
  line_reports: [
    { line: { physical_modes: [{ id: 'physical_mode:LocalTrain' }], links: ['d-elev', 'd-works', 'd-tomorrow', 'd-works-dup'].map((id) => ({ type: 'disruption', id })) } },
    { line: { physical_modes: [{ id: 'physical_mode:Bus' }], links: [{ type: 'disruption', id: 'd-bus' }] } },
  ],
};

type CapturedRequest = { url: string; init: RequestInit };

function stubFetch(response: Response | Error) {
  const captured: { current?: CapturedRequest } = {};
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    captured.current = { url: String(input), init: init ?? {} };
    if (response instanceof Error) throw response;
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

const BASE = {
  stopAreaId: 'IDFM:61579',
  from: '2026-12-05T07:00',
  to: '2026-12-05T09:00',
  apiKey: 'test-key',
};

describe('fetchStationDisruptions', () => {
  it('keeps overlapping rail disruptions, drops elevator and bus ones, deduplicates titles', async () => {
    const { fetchFn } = stubFetch(jsonResponse(fixture));

    const disruptions = await fetchStationDisruptions({ ...BASE, fetchFn });

    expect(disruptions).toEqual(['Travaux lignes H et K']);
  });

  it('returns nothing when no period overlaps the window', async () => {
    const { fetchFn } = stubFetch(jsonResponse(fixture));

    const disruptions = await fetchStationDisruptions({
      ...BASE,
      from: '2026-12-08T07:00',
      to: '2026-12-08T09:00',
      fetchFn,
    });

    expect(disruptions).toEqual([]);
  });

  it('sends the apikey header and the stop area URL', async () => {
    const { fetchFn, captured } = stubFetch(jsonResponse(fixture));

    await fetchStationDisruptions({ ...BASE, fetchFn });

    expect(captured.current?.url).toBe(
      'https://prim.iledefrance-mobilites.fr/marketplace/v2/navitia/stop_areas/stop_area%3AIDFM%3A61579/line_reports?count=50',
    );
    expect(new Headers(captured.current?.init.headers).get('apikey')).toBe('test-key');
  });

  it('throws ClubError PRIM_HTTP on non-2xx', async () => {
    const { fetchFn } = stubFetch(new Response('unauthorized', { status: 401 }));

    const error = await fetchStationDisruptions({ ...BASE, fetchFn }).catch(
      (err: unknown) => err,
    );

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('PRIM_HTTP');
    expect((error as ClubError).message).toContain('401');
  });
});

describe('realTransitDeps with PRIM', () => {
  let tempDir: string;
  const previousIndex = process.env.TRANSIT_INDEX_PATH;
  const previousKey = process.env.PRIM_API_KEY;

  beforeAll(async () => {
    const index = await buildTransitIndex(gtfsDir, ['Paris Gare du Nord']);
    tempDir = mkdtempSync(join(tmpdir(), 'club-prim-'));
    const path = join(tempDir, 'transit-index.json');
    writeFileSync(path, JSON.stringify(index));
    process.env.TRANSIT_INDEX_PATH = path;
    process.env.PRIM_API_KEY = 'test-key';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(() => {
    if (previousIndex === undefined) delete process.env.TRANSIT_INDEX_PATH;
    else process.env.TRANSIT_INDEX_PATH = previousIndex;
    if (previousKey === undefined) delete process.env.PRIM_API_KEY;
    else process.env.PRIM_API_KEY = previousKey;
  });

  it('upgrades an ok journey to disrupted and appends PRIM disruptions', async () => {
    const { fetchFn } = stubFetch(jsonResponse({
      disruptions: [
        {
          id: 'd-h',
          status: 'future',
          tags: [],
          severity: { effect: 'SIGNIFICANT_DELAYS' },
          application_periods: [{ begin: '20261213T080000', end: '20261213T093000' }],
          messages: [{ text: 'Travaux ligne H', channel: { types: ['title'] } }],
        },
      ],
      line_reports: [
        { line: { physical_modes: [{ id: 'physical_mode:LocalTrain' }], links: [{ type: 'disruption', id: 'd-h' }] } },
      ],
    }));

    const check = await realTransitDeps({ fetchFn }).checkJourney({
      stationId: 'IDFM:71411',
      arriveBy: '2026-12-13T09:30',
    });

    expect(check.status).toBe('disrupted');
    expect(check.disruptions).toEqual(['Travaux ligne H']);
  });

  it('keeps the GTFS result when PRIM fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { fetchFn } = stubFetch(new Error('network down'));

    const check = await realTransitDeps({ fetchFn }).checkJourney({
      stationId: 'IDFM:71411',
      arriveBy: '2026-12-13T09:30',
    });

    expect(check).toEqual({
      status: 'ok',
      departure: '2026-12-13T09:00',
      arrival: '2026-12-13T09:25',
      disruptions: [],
      boardings: [{ stationName: 'Paris Gare du Nord', departure: '09:00' }],
    });
    expect(warn).toHaveBeenCalled();
  });
});
