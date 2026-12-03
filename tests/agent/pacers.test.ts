import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelegramContext, TelegramMessage } from 'eve/channels/telegram';
import { DENIED_REPLY, onTelegramMessage } from '../../agent/channels/telegram';
import askPacersTool from '../../agent/tools/ask_pacers';
import pacerStatusTool from '../../agent/tools/pacer_status';
import type { GroupPace, LoopPlan, OutingPlan } from '../../lib/club/planner';
import { recordPacerReply } from '../../lib/club/pacers';
import { resetPublishStateForTests, setSenderForTests } from '../../lib/club/publish';
import { resetPacerStateForTests, savePlan } from '../../lib/club/store';
import type { GroupId } from '../../lib/club/types';

const fixturePath = fileURLToPath(
  new URL('../fixtures/pacers-december.csv', import.meta.url),
);

const ENV_KEYS = [
  'CLUB_CHANNEL',
  'CLUB_ORGANIZERS',
  'CLUB_PACERS',
  'PACERS_SHEET_CSV_PATH',
  'TELEGRAM_ORGANIZERS',
] as const;

let previousEnv: Record<string, string | undefined>;

beforeEach(() => {
  previousEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.PACERS_SHEET_CSV_PATH = fixturePath;
  resetPacerStateForTests();
});

afterEach(() => {
  resetPublishStateForTests();
  resetPacerStateForTests();
  for (const key of ENV_KEYS) {
    const value = previousEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function loop(id: 'discovery' | 'main'): LoopPlan {
  return {
    loop: id,
    targetKm: 10,
    actualKm: 10.2,
    elevationGainM: 120,
    waterPoints: [],
    longestDryKm: 4.2,
    gpx: '<gpx />',
    seed: 2,
  };
}

function group(id: GroupId): GroupPace {
  return {
    group: id,
    loop: id === 'discovery' ? 'discovery' : 'main',
    durationHours: 1,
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

function plan(id: string, date = '2026-12-05T09:00'): OutingPlan {
  return {
    id,
    station: {
      id: 'stop_area:SNCF:87686006',
      name: 'Paris Gare de Lyon',
      lat: 48.844305,
      lon: 2.374437,
    },
    date,
    maxTempC: 18,
    weatherNote: null,
    loops: [loop('discovery'), loop('main')],
    groups: [group('discovery'), group('easy'), group('intermediate'), group('fast')],
  };
}

function telegramMessage(userId: string, text: string): TelegramMessage {
  return {
    attachments: [],
    caption: '',
    chat: { id: userId, type: 'private' },
    from: { firstName: 'Test', id: userId, isBot: false },
    messageId: '1',
    raw: {},
    text,
  };
}

function fakeContext() {
  const sendMessage = vi.fn(async (_text: string) => ({ id: 'message-1', raw: null }));
  const request = vi.fn(async (_method: string, _body: unknown) => ({ ok: true, status: 200, body: {} }));
  const ctx = { telegram: { sendMessage, request } } as unknown as TelegramContext;
  return { ctx, sendMessage, request };
}

function approvalPrompt(input: unknown): string {
  const approval = askPacersTool.approval;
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

async function ask(planId: string) {
  return finalOutput(await askPacersTool.execute({ planId }, {} as never));
}

describe('ask_pacers approval', () => {
  it('names the station, the day and the number of available pacers', async () => {
    process.env.CLUB_PACERS = 'Alice:111,Bruno:222,Chloe:333';
    await savePlan(plan('plan-approval'));

    const prompt = approvalPrompt({ planId: 'plan-approval' });

    expect(prompt).toContain('Demander à 3 pacers de valider la sortie Paris Gare de Lyon');
    expect(prompt).toContain('samedi 5 décembre');
  });
});

describe('ask_pacers tool', () => {
  it('sends one message per pacer with an id, then stays idempotent', async () => {
    process.env.CLUB_PACERS = 'Alice:111,Bruno:222,Chloe:333';
    await savePlan(plan('plan-send'));
    const sender = vi.fn();
    setSenderForTests(sender);

    const output = await ask('plan-send');

    expect(output.status).toBe('asked');
    expect(output.recipients).toEqual(['111', '222', '333']);
    expect(sender).toHaveBeenCalledTimes(3);
    expect(sender.mock.calls.map(([recipient]) => recipient)).toEqual(['111', '222', '333']);

    const [, aliceText] = sender.mock.calls[0] as [string, string];
    expect(aliceText).toContain('Salut Alice !');
    expect(aliceText).toContain('Sortie Paris Gare de Lyon le samedi 5 décembre');
    expect(aliceText).toContain('départ 9 h 00');
    expect(aliceText).toContain('groupe Intermédiaire (10,2 km, fin vers 10:16)');
    expect(aliceText).toContain('Réponds OUI ou NON.');

    const second = await ask('plan-send');
    expect(second.status).toBe('already_asked');
    expect(sender).toHaveBeenCalledTimes(3);
  });

  it('reports maybe pacers and pacers without an id to the organizer', async () => {
    process.env.CLUB_PACERS = 'Alice:111';
    await savePlan(plan('plan-report'));
    setSenderForTests(vi.fn());

    const output = await ask('plan-report');

    expect(output.recipients).toEqual(['111']);
    expect(output.maybe).toEqual(['Émile']);
    expect(output.missing).toEqual(['Bruno', 'Chloé']);
    expect(output.report).toContain('Émile : peut-être, à relancer');
    expect(output.report).toContain('Bruno : pas de Telegram, à contacter à la main');
    expect(output.report).toContain('Chloé : pas de Telegram, à contacter à la main');
  });
});

describe('pacer replies over Telegram', () => {
  it('records OUI and notifies a different organizer chat', async () => {
    process.env.CLUB_PACERS = 'Alice:111';
    process.env.TELEGRAM_ORGANIZERS = '999';
    await savePlan(plan('plan-reply'));
    setSenderForTests(vi.fn());
    await ask('plan-reply');

    const { ctx, sendMessage, request } = fakeContext();
    const result = await onTelegramMessage(ctx, telegramMessage('111', 'Oui !'));

    expect(result).toBeNull();
    expect(sendMessage).toHaveBeenCalledWith("Merci, c'est noté !");
    expect(request).toHaveBeenCalledWith('sendMessage', {
      chat_id: '999',
      text: expect.stringContaining('Alice : ✅ (Intermédiaire). Réponses : 1/1.'),
    });
  });

  it('denies an unrelated message from a pacer', async () => {
    process.env.CLUB_PACERS = 'Alice:111';
    process.env.TELEGRAM_ORGANIZERS = '999';
    await savePlan(plan('plan-unrelated'));
    setSenderForTests(vi.fn());
    await ask('plan-unrelated');

    const { ctx, sendMessage } = fakeContext();
    const result = await onTelegramMessage(ctx, telegramMessage('111', 'quel temps demain ?'));

    expect(result).toBeNull();
    expect(sendMessage).toHaveBeenCalledWith(DENIED_REPLY);
  });

  it('records OUI from an organizer who is also a pacer, and still runs other turns', async () => {
    process.env.CLUB_PACERS = 'Alice:111';
    process.env.TELEGRAM_ORGANIZERS = '111';
    await savePlan(plan('plan-demo'));
    setSenderForTests(vi.fn());
    await ask('plan-demo');

    const { ctx, sendMessage, request } = fakeContext();
    const reply = await onTelegramMessage(ctx, telegramMessage('111', 'OUI'));

    expect(reply).toBeNull();
    expect(sendMessage.mock.calls[0][0]).toBe("Merci, c'est noté !");
    expect(sendMessage.mock.calls[1][0]).toContain('Alice : ✅ (Intermédiaire)');
    expect(request).not.toHaveBeenCalled();

    const followUp = await onTelegramMessage(ctx, telegramMessage('111', 'quel temps demain ?'));
    expect(followUp?.auth?.principalId).toBe('telegram:111');
  });
});

describe('pacer_status tool', () => {
  it('shows each pacer answer to the organizer', async () => {
    process.env.CLUB_PACERS = 'Alice:111';
    await savePlan(plan('plan-status'));
    setSenderForTests(vi.fn());
    await ask('plan-status');
    await recordPacerReply('111', 'Non');

    const output = await finalOutput(
      await pacerStatusTool.execute({ planId: 'plan-status' }, {} as never),
    );

    expect(output.status).toBe('ok');
    expect(output.pacers).toEqual([
      { pacer: 'Alice', group: 'intermediate', answer: 'no' },
    ]);
    expect(output.answered).toBe(1);
    expect(output.total).toBe(1);

    const rendered = await pacerStatusTool.toModelOutput!(output);
    const text = rendered.type === 'text' ? rendered.value : JSON.stringify(rendered);
    expect(text).toContain('Alice : ❌ (Intermédiaire)');
    expect(text).toContain('1/1');
  });
});
