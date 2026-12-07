import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { afterPublish } from '../../agent/schedules/outing-checks';
import publishOutingTool from '../../agent/tools/publish_outing';
import sendAlertTool from '../../agent/tools/send_alert';
import { LOOP_OF } from '../../lib/club/pace';
import type { GroupPace, LoopPlan, OutingPlan } from '../../lib/club/planner';
import {
  resetPublishStateForTests,
  setSenderForTests,
  wasSent,
} from '../../lib/club/publish';
import {
  getLatestOuting,
  markLatestOuting,
  resetStoreForTests,
  savePlan,
  setStoreBackendForTests,
} from '../../lib/club/store';
import { getSubscribers } from '../../lib/club/subscribers';
import { ClubError, type GroupId } from '../../lib/club/types';

vi.mock('../../agent/schedules/outing-checks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../agent/schedules/outing-checks')>();
  return { ...actual, afterPublish: vi.fn(actual.afterPublish) };
});

const station = {
  id: 'stop_area:SNCF:87686006',
  name: 'Paris Gare de Lyon',
  lat: 48.844305,
  lon: 2.374437,
};

function loop(): LoopPlan {
  return {
    loop: 'main',
    targetKm: 10,
    actualKm: 10.2,
    elevationGainM: 120,
    waterPoints: [{ name: 'Fontaine X', kmFromStart: 3.4 }],
    longestDryKm: 4.2,
    gpx: '<gpx />',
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

function plan(overrides: Partial<OutingPlan> = {}): OutingPlan {
  return {
    id: 'plan-1',
    station,
    date: '2026-12-13T09:00',
    maxTempC: 18,
    weatherNote: null,
    loops: [loop()],
    groups: [group('easy')],
    ...overrides,
  };
}

function approvalPrompt(tool: typeof publishOutingTool | typeof sendAlertTool, input: unknown): string {
  const approval = tool.approval;
  if (approval === undefined || typeof approval === 'function' || approval.prompt === undefined) {
    throw new Error('tool has no custom approval prompt');
  }
  return approval.prompt({ input, callId: 'call-1', toolName: 'test' } as never);
}

// defineTool executors may stream snapshots; tests keep the final one.
async function finalOutput<T>(result: T | AsyncIterable<T>): Promise<T> {
  if (Symbol.asyncIterator in Object(result)) {
    let last: T | undefined;
    for await (const value of result as AsyncIterable<T>) last = value;
    if (last === undefined) throw new Error('tool produced no output');
    return last;
  }
  return result as T;
}

async function run<T>(result: T | Promise<T> | AsyncIterable<T>): Promise<T> {
  return finalOutput(await result);
}

beforeEach(async () => {
  resetStoreForTests();
  process.env.CLUB_CHANNEL = 'whatsapp';
  process.env.CLUB_SUBSCRIBERS = '33612345678, +33 6 98 76 54 32';
  await savePlan(plan());
});

afterEach(() => {
  resetPublishStateForTests();
  delete process.env.CLUB_CHANNEL;
  delete process.env.CLUB_SUBSCRIBERS;
});

describe('getSubscribers', () => {
  it('reads a comma-separated WhatsApp list and normalizes numbers', () => {
    expect(getSubscribers('33612345678, +33 6 98 76 54 32')).toEqual([
      '33612345678',
      '33698765432',
    ]);
  });

  it('returns an empty list when the env var is missing or blank', () => {
    const previous = process.env.CLUB_SUBSCRIBERS;
    delete process.env.CLUB_SUBSCRIBERS;
    try {
      expect(getSubscribers()).toEqual([]);
    } finally {
      process.env.CLUB_SUBSCRIBERS = previous;
    }
    expect(getSubscribers('')).toEqual([]);
    expect(getSubscribers('  ,  ')).toEqual([]);
  });
});

describe('publish_outing tool', () => {
  it('requires approval with a French prompt naming the station and member count', () => {
    const approval = publishOutingTool.approval;

    expect(approval).toBeDefined();
    const prompt = approvalPrompt(publishOutingTool, { planId: 'plan-1' });
    expect(prompt).toContain('Publier la sortie Paris Gare de Lyon');
    expect(prompt).toContain('2 membres');
  });

  it('sends the formatted plan to every subscriber', async () => {
    const sender = vi.fn();
    setSenderForTests(sender);

    const output = await run(publishOutingTool.execute({ planId: 'plan-1' }, {} as never));

    expect(output.status).toBe('sent');
    expect(sender).toHaveBeenCalledTimes(2);
    expect(sender.mock.calls.map(([recipient]) => recipient)).toEqual([
      '33612345678',
      '33698765432',
    ]);
    for (const [, text] of sender.mock.calls) {
      expect(text).toContain('Paris Gare de Lyon');
      expect(text).toContain('Easy');
    }
  });

  it('keeps broadcasting when one member fails and still marks the outing sent', async () => {
    const sender = vi.fn(async (recipient: string) => {
      if (recipient === '33612345678') throw new Error('403 blocked by member');
    });
    setSenderForTests(sender);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const output = await run(publishOutingTool.execute({ planId: 'plan-1' }, {} as never));

    expect(output.status).toBe('sent');
    expect(output.sent).toEqual(['33698765432']);
    expect(output.failed).toEqual(['33612345678']);
    expect(sender).toHaveBeenCalledTimes(2);
    expect(await wasSent('plan-1', 'publish_outing')).toBe(true);

    const modelOutput = await publishOutingTool.toModelOutput!(output);
    const text = modelOutput.type === 'text' ? modelOutput.value : '';
    expect(text).toContain('1 membre(s)');
    expect(text).toContain('1 échec');

    const second = await run(publishOutingTool.execute({ planId: 'plan-1' }, {} as never));
    expect(second.status).toBe('already_sent');
    expect(sender).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('records the published plan as the latest outing of its day', async () => {
    await run(publishOutingTool.execute({ planId: 'plan-1' }, {} as never));

    expect(await getLatestOuting(station.id, '2026-12-13')).toBe('plan-1');
  });

  it('restores the latest-outing marker when the plan was already sent', async () => {
    await run(publishOutingTool.execute({ planId: 'plan-1' }, {} as never));
    await markLatestOuting({ ...plan(), id: 'plan-other' });

    const second = await run(publishOutingTool.execute({ planId: 'plan-1' }, {} as never));

    expect(second.status).toBe('already_sent');
    expect(await getLatestOuting(station.id, '2026-12-13')).toBe('plan-1');
  });

  it('returns already_sent on a second successful call without sending again', async () => {
    const sender = vi.fn();
    setSenderForTests(sender);

    await run(publishOutingTool.execute({ planId: 'plan-1' }, {} as never));
    const second = await run(publishOutingTool.execute({ planId: 'plan-1' }, {} as never));

    expect(second.status).toBe('already_sent');
    expect(sender).toHaveBeenCalledTimes(2);
  });

  it('reports failed checks without failing an already delivered publication', async () => {
    const previousOrganizers = process.env.CLUB_ORGANIZERS;
    process.env.CLUB_ORGANIZERS = '33612345678';
    await savePlan(plan({ date: '2030-12-13T09:00' }));
    const sender = vi.fn();
    setSenderForTests(sender);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const actual = await vi.importActual<typeof import('../../agent/schedules/outing-checks')>(
      '../../agent/schedules/outing-checks',
    );
    const failingWriter = {
      create: vi.fn(async () => {
        throw new Error('schedule backend down');
      }),
    };
    vi.mocked(afterPublish).mockImplementationOnce((outing) =>
      actual.afterPublish(outing, failingWriter),
    );

    try {
      const output = await run(publishOutingTool.execute({ planId: 'plan-1' }, {} as never));

      expect(output.status).toBe('sent');
      expect(output.checks).toBe('failed');
      expect(sender).toHaveBeenCalledTimes(2);
      expect(await wasSent('plan-1', 'publish_outing')).toBe(true);

      const modelOutput = await publishOutingTool.toModelOutput!(output);
      const text = modelOutput.type === 'text' ? modelOutput.value : '';
      expect(text.toLowerCase()).toContain(
        "les vérifications automatiques n'ont pas pu être programmées",
      );
    } finally {
      warn.mockRestore();
      if (previousOrganizers === undefined) delete process.env.CLUB_ORGANIZERS;
      else process.env.CLUB_ORGANIZERS = previousOrganizers;
    }
  });

  it('throws ClubError PLAN_NOT_FOUND for an unknown plan', async () => {
    setSenderForTests(vi.fn());

    const error = await run(
      publishOutingTool.execute({ planId: 'missing' }, {} as never),
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('PLAN_NOT_FOUND');
  });
});

describe('send_alert tool', () => {
  it('requires approval with a French prompt naming the member count', () => {
    const approval = sendAlertTool.approval;

    expect(approval).toBeDefined();
    const prompt = approvalPrompt(sendAlertTool, { planId: 'plan-1', text: 'Train supprimé.' });
    expect(prompt).toContain('Envoyer cette alerte à 2 membres');
  });

  it('shows the exact alert text in the approval prompt', () => {
    const prompt = approvalPrompt(sendAlertTool, { planId: 'plan-1', text: 'Train supprimé.' });

    expect(prompt).toContain('« Train supprimé. »');
  });

  it('sends the exact alert text to every subscriber', async () => {
    const sender = vi.fn();
    setSenderForTests(sender);

    const output = await run(
      sendAlertTool.execute({ planId: 'plan-1', text: 'Train supprimé.' }, {} as never),
    );

    expect(output.status).toBe('sent');
    expect(sender).toHaveBeenCalledTimes(2);
    for (const [, text] of sender.mock.calls) expect(text).toBe('Train supprimé.');
  });

  it('is idempotent per tool, so an alert still sends after a publication', async () => {
    const sender = vi.fn();
    setSenderForTests(sender);

    await run(publishOutingTool.execute({ planId: 'plan-1' }, {} as never));
    const output = await run(
      sendAlertTool.execute({ planId: 'plan-1', text: 'Train supprimé.' }, {} as never),
    );

    expect(output.status).toBe('sent');
    expect(sender).toHaveBeenCalledTimes(4);

    const second = await run(
      sendAlertTool.execute({ planId: 'plan-1', text: 'Train supprimé.' }, {} as never),
    );
    expect(second.status).toBe('already_sent');
    expect(sender).toHaveBeenCalledTimes(4);

    const other = await run(
      sendAlertTool.execute({ planId: 'plan-1', text: 'Météo : orages prévus.' }, {} as never),
    );
    expect(other.status).toBe('sent');
    expect(sender).toHaveBeenCalledTimes(6);
  });

  it('throws ClubError PLAN_NOT_FOUND for an unknown plan', async () => {
    setSenderForTests(vi.fn());

    const error = await run(
      sendAlertTool.execute({ planId: 'missing', text: 'Train supprimé.' }, {} as never),
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('PLAN_NOT_FOUND');
  });

  it('hashes the alert text so long alerts with slashes stay one marker segment', async () => {
    const documents = new Map<string, string>();
    setStoreBackendForTests({
      async get(path) {
        return documents.get(path) ?? null;
      },
      async put(path, body) {
        documents.set(path, body);
      },
      async list(prefix) {
        return [...documents.keys()].filter((path) => path.startsWith(prefix));
      },
    });

    try {
      await savePlan(plan());
      const sender = vi.fn();
      setSenderForTests(sender);
      const longText = 'a/'.repeat(2000);
      const hash = createHash('sha256').update(longText).digest('hex').slice(0, 16);

      const output = await run(
        sendAlertTool.execute({ planId: 'plan-1', text: longText }, {} as never),
      );
      expect(output.status).toBe('sent');
      expect(sender).toHaveBeenCalledTimes(2);

      const marker = `club/sent/send_alert-plan-1:${hash}.json`;
      expect(documents.has(marker)).toBe(true);
      const markerPath = [...documents.keys()].find((path) => path.startsWith('club/sent/'));
      expect(markerPath).toBe(marker);
      expect(markerPath?.slice('club/sent/'.length)).not.toContain('/');

      const second = await run(
        sendAlertTool.execute({ planId: 'plan-1', text: longText }, {} as never),
      );
      expect(second.status).toBe('already_sent');
      expect(sender).toHaveBeenCalledTimes(2);

      const other = await run(
        sendAlertTool.execute({ planId: 'plan-1', text: 'Autre alerte.' }, {} as never),
      );
      expect(other.status).toBe('sent');
      expect(sender).toHaveBeenCalledTimes(4);
    } finally {
      setStoreBackendForTests(null);
    }
  });
});
