import { describe, expect, it, vi } from 'vitest';
import { formatCanaryAlert, runCanary } from '../../lib/club/canary';
import { sendTelegramText } from '../../lib/club/channel';
import type { ClubDeps } from '../../lib/club/deps';
import type { PlannerDeps } from '../../lib/club/planner';
import type { GpxPoint } from '../../lib/omnitrail/types';

// Thursday 3 December 2026, 09:00 in Europe/Paris.
const NOW = Date.UTC(2026, 11, 3, 8, 0, 0);

const STATION = {
  id: 'stop_area:SNCF:87686006',
  name: 'Chantilly-Gouvieux',
  lat: 49.17,
  lon: 2.47,
};

// A closed ~8 km square around the station: valid for a target of 8 km.
function loopPoints(): GpxPoint[] {
  const ele = 50;
  return [
    { lat: 49.17, lon: 2.47, ele },
    { lat: 49.188, lon: 2.47, ele },
    { lat: 49.188, lon: 2.4974, ele },
    { lat: 49.17, lon: 2.4974, ele },
    { lat: 49.17, lon: 2.47, ele },
  ];
}

function plannerDeps(): PlannerDeps {
  return {
    generateRoundTrip: (async () => ({
      points: loopPoints(),
      trailShare: 0,
    })) as unknown as PlannerDeps['generateRoundTrip'],
    fetchPOIsAround: (async () => [
      {
        id: 'water-0',
        name: "Point d'eau du château",
        lat: 49.179,
        lon: 2.4837,
        type: 'Point d’eau',
        distanceFromTrackM: 0,
        hasWater: true,
        hasFood: false,
      },
    ]) as unknown as PlannerDeps['fetchPOIsAround'],
    fetchWeather: (async () => [
      { timestampSec: 1_800_000_000, temperatureC: 12, isRaining: false },
    ]) as unknown as PlannerDeps['fetchWeather'],
    now: () => new Date(NOW),
    orsApiKey: 'test-key',
  };
}

function fakeDeps(overrides: Partial<ClubDeps['transit']> = {}): ClubDeps {
  return {
    planner: plannerDeps(),
    transit: {
      findStations: async () => [STATION],
      checkJourney: async () => ({
        status: 'ok',
        departure: '2026-12-06T07:35',
        arrival: '2026-12-06T08:10',
        disruptions: [],
        boardings: [],
      }),
      nearestStation: async () => null,
      ...overrides,
    },
    weather: {} as never,
    pacers: {} as never,
  };
}

describe('runCanary', () => {
  it('reports three green steps when every real dependency answers', async () => {
    const report = await runCanary(fakeDeps(), () => NOW);

    expect(report.ok).toBe(true);
    expect(report.steps.map((step) => step.name)).toEqual(['transit_index', 'journey', 'plan']);
    for (const step of report.steps) {
      expect(step.ok).toBe(true);
      expect(step.ms).toBeGreaterThanOrEqual(0);
    }
    expect(report.steps[0].detail).toContain('Chantilly');
    expect(report.steps[1].detail).toBe('ok');
    expect(report.steps[2].detail).toContain('km');
    expect(report.steps[2].detail).toContain("point(s) d'eau");
  });

  it('checks the next Sunday at 09:00 Europe/Paris', async () => {
    const checkJourney = vi.fn(async () => ({
      status: 'ok' as const,
      disruptions: [],
      boardings: [],
    }));

    await runCanary(fakeDeps({ checkJourney }), () => NOW);

    expect(checkJourney).toHaveBeenCalledWith({
      stationId: STATION.id,
      arriveBy: '2026-12-06T09:00',
    });
  });

  it('keeps running the other steps when the transit index throws', async () => {
    const report = await runCanary(
      fakeDeps({
        findStations: async () => {
          throw new Error('index indisponible');
        },
      }),
      () => NOW,
    );

    expect(report.ok).toBe(false);
    expect(report.steps).toHaveLength(3);
    expect(report.steps[0]).toMatchObject({ name: 'transit_index', ok: false });
    expect(report.steps[0].detail).toBe('index indisponible');
    // The plan step still exercised the planner with known coordinates.
    expect(report.steps[2].name).toBe('plan');
    expect(report.steps[2].ok).toBe(true);
  });

  it('fails the plan step when Overpass is down, even though the planner still returns a loop', async () => {
    const deps = fakeDeps();
    deps.planner.fetchPOIsAround = (async () => {
      throw new Error('429 Too Many Requests');
    }) as unknown as PlannerDeps['fetchPOIsAround'];

    const report = await runCanary(deps, () => NOW);

    expect(report.ok).toBe(false);
    expect(report.steps[2]).toMatchObject({ name: 'plan', ok: false });
    expect(report.steps[2].detail).toContain('Overpass');
  });

  it('counts a date without trains as a working check, not an outage', async () => {
    const report = await runCanary(
      fakeDeps({
        checkJourney: async () => ({ status: 'no_journey', disruptions: [], boardings: [] }),
      }),
      () => NOW,
    );

    // Works can cancel every direct train: the canary checks the lookup, not the timetable.
    expect(report.ok).toBe(true);
    expect(report.steps[1]).toMatchObject({ ok: true, detail: 'no_journey' });
  });
});

describe('formatCanaryAlert', () => {
  it('lists failing steps first, with their duration and detail', () => {
    const text = formatCanaryAlert({
      ok: false,
      steps: [
        { name: 'transit_index', ok: true, ms: 1800, detail: 'Chantilly-Gouvieux' },
        { name: 'plan', ok: false, ms: 3200, detail: 'Aucune boucle générée.' },
        { name: 'journey', ok: true, ms: 400, detail: 'ok' },
      ],
    });

    expect(text).toContain('⚠️ Canary OmniTrail : 1 étape en échec');
    const lines = text.split('\n');
    expect(lines[1]).toBe('❌ plan (3200 ms) : Aucune boucle générée.');
    expect(lines[2]).toBe('✅ transit_index (1800 ms) : Chantilly-Gouvieux');
    expect(lines[3]).toBe('✅ journey (400 ms) : ok');
  });

  it('pluralises several failures', () => {
    const text = formatCanaryAlert({
      ok: false,
      steps: [
        { name: 'transit_index', ok: false, ms: 1 },
        { name: 'journey', ok: false, ms: 1 },
        { name: 'plan', ok: true, ms: 1 },
      ],
    });

    expect(text).toContain('2 étapes en échec');
  });
});

describe('sendTelegramText', () => {
  // The alert must reach the organizer verbatim even when the model or AI Gateway
  // is down, so it goes straight to the Bot API instead of through an agent session.
  it('posts the text verbatim to the organizer through Bot API sendMessage', async () => {
    const fetchFn = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));

    await sendTelegramText('42', '⚠️ Canary OmniTrail : 1 étape en échec', {
      token: 'bot-token',
      fetch: fetchFn as unknown as typeof fetch,
    });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.telegram.org/botbot-token/sendMessage');
    expect(JSON.parse(String(init.body))).toEqual({
      chat_id: '42',
      text: '⚠️ Canary OmniTrail : 1 étape en échec',
    });
  });

  it('throws without leaking the token when Telegram refuses the message', async () => {
    const fetchFn = vi.fn(async () => new Response('{"ok":false}', { status: 403 }));

    const sending = sendTelegramText('42', 'x', {
      token: 'bot-token',
      fetch: fetchFn as unknown as typeof fetch,
    });

    await expect(sending).rejects.toThrow('HTTP 403');
    await expect(sending).rejects.not.toThrow('bot-token');
  });
});
