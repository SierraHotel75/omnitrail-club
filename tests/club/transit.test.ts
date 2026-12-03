import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkJourney, findStations } from '../../lib/club/transit';
import { ClubError } from '../../lib/club/types';

const placesFixture = JSON.parse(
  readFileSync(fileURLToPath(new URL('../fixtures/navitia-places.json', import.meta.url)), 'utf8'),
);
const journeysFixture = JSON.parse(
  readFileSync(fileURLToPath(new URL('../fixtures/navitia-journeys.json', import.meta.url)), 'utf8'),
);

type CapturedRequest = { url: string; init: RequestInit; headers: Headers };

function stubFetch(response: Response) {
  const captured: { current?: CapturedRequest } = {};
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    captured.current = {
      url: String(input),
      init: init ?? {},
      headers: new Headers(init?.headers),
    };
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

const API_KEY = 'sncf-test-key';
const EXPECTED_AUTH = `Basic ${Buffer.from(`${API_KEY}:`).toString('base64')}`;

describe('findStations', () => {
  it('sends basic auth and stop_area filter', async () => {
    const { fetchFn, captured } = stubFetch(jsonResponse(placesFixture));

    await findStations('Chantilly', { apiKey: API_KEY, fetchFn });

    const url = captured.current?.url ?? '';
    expect(url.startsWith('https://api.sncf.com/v1/coverage/sncf/places?')).toBe(true);
    expect(url).toContain('q=Chantilly');
    expect(url.includes('type%5B%5D=stop_area') || url.includes('type[]=stop_area')).toBe(true);
    expect(captured.current?.headers.get('Authorization')).toBe(EXPECTED_AUTH);
  });

  it('returns all candidates for an ambiguous name', async () => {
    const { fetchFn } = stubFetch(jsonResponse(placesFixture));

    const stations = await findStations('Chantilly', { apiKey: API_KEY, fetchFn });

    expect(stations).toHaveLength(3);
    expect(stations.every((station) => station.id.startsWith('stop_area:'))).toBe(true);
    expect(stations.map((station) => station.name)).toContain('Chantilly - Gouvieux (Chantilly)');
  });

  it('maps coordinates from the stop_area', async () => {
    const { fetchFn } = stubFetch(jsonResponse(placesFixture));

    const stations = await findStations('Chantilly', { apiKey: API_KEY, fetchFn });

    expect(stations[0]).toEqual({
      id: 'stop_area:SNCF:87271016',
      name: 'Chantilly - Gouvieux (Chantilly)',
      lat: 49.184024,
      lon: 2.474886,
    });
  });

  it('throws ClubError SNCF_HTTP on non-2xx', async () => {
    const { fetchFn } = stubFetch(new Response('unauthorized', { status: 401 }));

    const error = await findStations('Chantilly', { apiKey: API_KEY, fetchFn }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('SNCF_HTTP');
    expect((error as ClubError).message).toContain('401');
  });
});

describe('checkJourney', () => {
  const base = {
    fromId: 'stop_area:SNCF:87686006',
    toId: 'stop_area:SNCF:87271016',
    arriveBy: '2026-12-13T07:30',
    apiKey: API_KEY,
  };

  it('reports ok for a clean journey and formats the arrival datetime', async () => {
    const { fetchFn, captured } = stubFetch(jsonResponse(journeysFixture));

    const check = await checkJourney({ ...base, fetchFn });

    const url = captured.current?.url ?? '';
    expect(url).toContain('/journeys?');
    expect(url).toContain('from=stop_area%3ASNCF%3A87686006');
    expect(url).toContain('to=stop_area%3ASNCF%3A87271016');
    expect(url).toContain('datetime=20261213T073000');
    expect(url).toContain('datetime_represents=arrival');
    expect(captured.current?.headers.get('Authorization')).toBe(EXPECTED_AUTH);

    expect(check.status).toBe('ok');
    expect(check.disruptions).toEqual([]);
    expect(check.departure).toBe('2026-12-13T06:30');
    expect(check.arrival).toBe('2026-12-13T07:35');
  });

  it('collects disruption messages from the response', async () => {
    const body = {
      ...journeysFixture,
      disruptions: [
        { messages: [{ text: 'Travaux entre Paris et Creil.' }] },
        { messages: [{ text: 'Train supprimé à 7 h 12.' }] },
      ],
    };
    const { fetchFn } = stubFetch(jsonResponse(body));

    const check = await checkJourney({ ...base, fetchFn });

    expect(check.status).toBe('disrupted');
    expect(check.disruptions).toEqual([
      'Travaux entre Paris et Creil.',
      'Train supprimé à 7 h 12.',
    ]);
  });

  it('is disrupted when the journey status is not empty', async () => {
    const body = {
      journeys: [{ ...journeysFixture.journeys[0], status: 'NO_SERVICE' }],
      disruptions: [],
    };
    const { fetchFn } = stubFetch(jsonResponse(body));

    const check = await checkJourney({ ...base, fetchFn });

    expect(check.status).toBe('disrupted');
    expect(check.disruptions).toEqual(['NO_SERVICE']);
  });

  it('reports no_journey when journeys is empty', async () => {
    const { fetchFn } = stubFetch(jsonResponse({ journeys: [], disruptions: [] }));

    const check = await checkJourney({ ...base, fetchFn });

    expect(check.status).toBe('no_journey');
    expect(check.disruptions).toEqual([]);
  });

  it('throws ClubError SNCF_HTTP on non-2xx', async () => {
    const { fetchFn } = stubFetch(new Response('boom', { status: 500 }));

    const error = await checkJourney({ ...base, fetchFn }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('SNCF_HTTP');
  });
});
