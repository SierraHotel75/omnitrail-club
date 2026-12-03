import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ScheduleClientCreate,
  ScheduleExpression,
  ScheduleProviderContext,
} from 'eve/schedules';
import { inMemoryScheduleProvider } from 'eve/schedules/testing';
import outingChecks, {
  afterPublish,
  checkInstruction,
  type OutingCheckPayload,
} from '../../agent/schedules/outing-checks';
import { LOOP_OF } from '../../lib/club/pace';
import type { GroupPace, LoopPlan, OutingPlan } from '../../lib/club/planner';
import type { GroupId } from '../../lib/club/types';

const ENV_KEYS = [
  'CLUB_ORGANIZERS',
  'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_APP_SECRET',
  'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_VERIFY_TOKEN',
] as const;

let previousEnv: Record<string, string | undefined>;

beforeEach(() => {
  previousEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.CLUB_ORGANIZERS = '+33 6 12 34 56 78, 33698765432';
  process.env.WHATSAPP_ACCESS_TOKEN = 'x';
  process.env.WHATSAPP_APP_SECRET = 'x';
  process.env.WHATSAPP_PHONE_NUMBER_ID = 'phone-id';
  process.env.WHATSAPP_VERIFY_TOKEN = 'x';
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = previousEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function loop(): LoopPlan {
  return {
    loop: 'main',
    targetKm: 10,
    actualKm: 10.2,
    elevationGainM: 120,
    waterPoints: [],
    longestDryKm: 4.2,
    gpx: '<gpx />',
    seed: 2,
  };
}

function group(id: GroupId, durationHours: number): GroupPace {
  return {
    group: id,
    loop: LOOP_OF[id],
    durationHours,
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
      name: 'Paris Gare de Lyon',
      lat: 48.844305,
      lon: 2.374437,
    },
    date: '2026-12-13T09:00',
    maxTempC: 18,
    weatherNote: null,
    loops: [loop()],
    groups: [group('easy', 1), group('fast', 2.5)],
  };
}

function memoryWriter() {
  const provider = inMemoryScheduleProvider({
    now: () => new Date('2026-12-01T00:00:00Z'),
  });
  const sends: string[] = [];
  const to = vi.fn(() => ({
    send: async (message: string) => {
      sends.push(message);
    },
  }));
  const context: ScheduleProviderContext = {
    abortSignal: new AbortController().signal,
    collection: 'outing-checks',
    namespace: 'tests',
    operationId: 'test-operation',
    target: {
      key: 'tests',
      deliver: async (delivery) => {
        await outingChecks.run({
          payload: delivery.payload as OutingCheckPayload,
          occurrence: { ...delivery.occurrence, collection: 'outing-checks' },
          auth: {
            authenticator: 'whatsapp',
            principalType: 'user',
            principalId: '33612345678',
            attributes: {},
          },
          schedule: { disable: async () => {}, delete: async () => {} },
          to: to as never,
          waitUntil: () => {},
        });
      },
    },
  };
  const payloads: OutingCheckPayload[] = [];
  const created: Awaited<ReturnType<typeof provider.create>>[] = [];

  return {
    provider,
    context,
    payloads,
    created,
    sends,
    client: {
      async create(input: ScheduleClientCreate<OutingCheckPayload>) {
        payloads.push(input.payload);
        const record = await provider.create(
          { ...context, operationId: `${context.operationId}-${payloads.length}` },
          {
            name: input.name,
            expression: input.expression as ScheduleExpression,
            payload: input.payload,
          },
        );
        created.push(record);
        return record;
      },
    },
  };
}

describe('afterPublish', () => {
  it('creates the four checks with the in-memory provider', async () => {
    const writer = memoryWriter();

    await afterPublish(plan(), writer.client);

    const page = await writer.provider.list(writer.context, { limit: 100 });
    expect(page.data).toHaveLength(4);
    expect(
      page.data
        .map((record) => (record.expression.type === 'single' ? record.expression.at : null))
        .sort(),
    ).toEqual(
      ['2026-12-12T18:00', '2026-12-12T18:00', '2026-12-13T07:00', '2026-12-13T13:30'].sort(),
    );
    expect(writer.payloads.map((payload) => payload.check)).toEqual([
      'transit',
      'weather',
      'transit',
      'feedback',
    ]);
    for (const payload of writer.payloads) {
      expect(payload.notify).toEqual({
        adapterName: 'whatsapp',
        threadId: 'whatsapp:phone-id:33612345678',
      });
      expect(payload.lat).toBe(48.844305);
      expect(payload.lon).toBe(2.374437);
    }

    await writer.provider.invoke(
      { ...writer.context, operationId: 'invoke-1' },
      writer.created[0].name,
    );
    expect(writer.sends).toHaveLength(1);
    expect(writer.sends[0]).toContain('plan-1');
    expect(writer.sends[0]).toContain('check_transit');
    expect(writer.sends[0]).toContain('Paris Gare de Lyon');
  });
});

describe('checkInstruction', () => {
  it('tells the agent to call check_weather with the station coordinates', () => {
    const message = checkInstruction({
      planId: 'plan-1',
      check: 'weather',
      stationId: 'stop_area:SNCF:87686006',
      stationName: 'Paris Gare de Lyon',
      lat: 48.844305,
      lon: 2.374437,
      date: '2026-12-13T09:00',
      notify: { adapterName: 'whatsapp', threadId: 'whatsapp:phone-id:33612345678' },
    });

    expect(message).toContain('check_weather');
    expect(message).toContain('48.844305');
    expect(message).toContain('2.374437');
    expect(message).toContain('2026-12-13T09:00');
  });
});

describe('outing-checks schedule', () => {
  it('asks the organizer for real times and feedback after the outing', async () => {
    const send = vi.fn(async (_message: string) => undefined);
    const to = vi.fn(() => ({ send }));

    await outingChecks.run({
      payload: {
        planId: 'plan-1',
        check: 'feedback',
        stationId: 'stop_area:SNCF:87686006',
        stationName: 'Paris Gare de Lyon',
        lat: 48.844305,
        lon: 2.374437,
        date: '2026-12-13T09:00',
        notify: { adapterName: 'whatsapp', threadId: 'whatsapp:phone-id:33612345678' },
      },
      occurrence: {
        executionId: 'exec-2',
        name: 'plan-1-feedback',
        scheduleId: 'schedule-2',
        scheduledAt: '2026-12-13T12:30:00.000Z',
        collection: 'outing-checks',
      },
      auth: {
        authenticator: 'whatsapp',
        principalType: 'user',
        principalId: '33612345678',
        attributes: {},
      },
      schedule: { disable: vi.fn(), delete: vi.fn() },
      to: to as never,
      waitUntil: vi.fn(),
    });

    const [[message]] = send.mock.calls;
    expect(message).toContain('plan-1');
    expect(message).toContain('temps réels');
    expect(message).toContain('ressenti');
  });
});
