import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelegramChatType, TelegramContext, TelegramMessage } from 'eve/channels/telegram';
import outingChecks, { afterPublish } from '../../agent/schedules/outing-checks';
import publishOutingTool from '../../agent/tools/publish_outing';
import telegram, { DENIED_REPLY, onTelegramMessage } from '../../agent/channels/telegram';
import { activeChannel, sendTo } from '../../lib/club/channel';
import { LOOP_OF } from '../../lib/club/pace';
import type { GroupPace, LoopPlan, OutingPlan } from '../../lib/club/planner';
import { resetPublishStateForTests, setSenderForTests } from '../../lib/club/publish';
import { savePlan } from '../../lib/club/store';
import type { GroupId } from '../../lib/club/types';

const ENV_KEYS = [
  'CLUB_CHANNEL',
  'CLUB_SUBSCRIBERS',
  'TELEGRAM_ORGANIZERS',
  'TELEGRAM_SUBSCRIBERS',
] as const;

let previousEnv: Record<string, string | undefined>;

beforeEach(() => {
  previousEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
});

afterEach(() => {
  resetPublishStateForTests();
  for (const key of ENV_KEYS) {
    const value = previousEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function telegramMessage(
  userId: string,
  text: string,
  chatType: TelegramChatType = 'private',
): TelegramMessage {
  return {
    attachments: [],
    caption: '',
    chat: { id: userId, type: chatType },
    from: { firstName: 'Test', id: userId, isBot: false },
    messageId: '1',
    raw: {},
    text,
  };
}

function fakeContext() {
  const sendMessage = vi.fn(async () => ({ id: 'message-1', raw: null }));
  const ctx = { telegram: { sendMessage } } as unknown as TelegramContext;
  return { ctx, sendMessage };
}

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

function group(id: GroupId): GroupPace {
  return {
    group: id,
    loop: LOOP_OF[id],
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

function plan(): OutingPlan {
  return {
    id: 'plan-telegram',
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
    groups: [group('easy')],
  };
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

describe('activeChannel', () => {
  it('defaults to telegram and follows CLUB_CHANNEL', () => {
    expect(activeChannel()).toBe('telegram');
    expect(activeChannel('telegram')).toBe('telegram');
    expect(activeChannel('whatsapp')).toBe('whatsapp');
  });
});

describe('telegram onMessage', () => {
  it('answers /start with the sender id, without a model turn', async () => {
    const { ctx, sendMessage } = fakeContext();

    const result = await onTelegramMessage(ctx, telegramMessage('42', '/start'));

    expect(result).toBeNull();
    expect(sendMessage).toHaveBeenCalledWith(
      "Salut ! Ton identifiant Telegram est 42. Transmets-le à l'organisateur du club.",
    );
  });

  it('starts a turn for an organizer in a private chat', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42, 77';
    const { ctx, sendMessage } = fakeContext();

    const result = await onTelegramMessage(ctx, telegramMessage('77', 'Salut'));

    expect(result?.auth?.principalId).toBe('telegram:77');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('denies a stranger without starting a turn', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42';
    const { ctx, sendMessage } = fakeContext();

    const result = await onTelegramMessage(ctx, telegramMessage('99', 'Salut'));

    expect(result).toBeNull();
    expect(sendMessage).toHaveBeenCalledWith(DENIED_REPLY);
  });

  it('ignores non-private chats', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42';
    const { ctx, sendMessage } = fakeContext();

    const result = await onTelegramMessage(ctx, telegramMessage('42', 'Salut', 'group'));

    expect(result).toBeNull();
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe('telegram delivery', () => {
  it('publishes one message per TELEGRAM_SUBSCRIBERS id', async () => {
    process.env.CLUB_CHANNEL = 'telegram';
    process.env.CLUB_SUBSCRIBERS = '33612345678';
    process.env.TELEGRAM_SUBSCRIBERS = '111, 222';
    const sender = vi.fn();
    setSenderForTests(sender);
    await savePlan(plan());

    const output = await finalOutput(
      await publishOutingTool.execute({ planId: 'plan-telegram' }, {} as never),
    );

    expect(output.status).toBe('sent');
    expect(sender.mock.calls.map(([recipient]) => recipient)).toEqual(['111', '222']);
    for (const [, text] of sender.mock.calls) {
      expect(text).toContain('Paris Gare de Lyon');
    }
  });

  it('sends through the Telegram channel to a chatId', async () => {
    process.env.CLUB_CHANNEL = 'telegram';
    const send = vi.fn(async (_message: string) => undefined);
    const to = vi.fn(() => ({ send }));

    await sendTo({ to } as never, '777', 'Bonjour');

    expect(to).toHaveBeenCalledWith(telegram, { chatId: '777' });
    expect(send).toHaveBeenCalledWith('Bonjour', { auth: null });
  });

  it('targets the first TELEGRAM_ORGANIZERS id for the schedule', async () => {
    process.env.CLUB_CHANNEL = 'telegram';
    process.env.TELEGRAM_ORGANIZERS = '42, 77';
    const send = vi.fn(async (_message: string) => undefined);
    const to = vi.fn(() => ({ send }));

    await outingChecks.run({
      payload: {
        planId: 'plan-telegram',
        check: 'feedback',
        stationId: 'stop_area:SNCF:87686006',
        stationName: 'Paris Gare de Lyon',
        lat: 48.844305,
        lon: 2.374437,
        date: '2026-12-13T09:00',
        notify: { recipient: '42' },
      },
      occurrence: {
        executionId: 'exec-telegram',
        name: 'plan-telegram-feedback',
        scheduleId: 'schedule-telegram',
        scheduledAt: '2026-12-13T12:30:00.000Z',
        collection: 'outing-checks',
      },
      auth: {
        authenticator: 'telegram-webhook',
        principalType: 'user',
        principalId: 'telegram:42',
        attributes: {},
      },
      schedule: { disable: vi.fn(), delete: vi.fn() },
      to: to as never,
      waitUntil: vi.fn(),
    });

    expect(to).toHaveBeenCalledWith(telegram, { chatId: '42' });
    expect(send.mock.calls[0][0]).toContain('plan-telegram');
  });

  it('afterPublish stores the first Telegram organizer as recipient', async () => {
    process.env.CLUB_CHANNEL = 'telegram';
    process.env.TELEGRAM_ORGANIZERS = '42, 77';
    const payloads: { notify: { recipient: string } }[] = [];

    await afterPublish(plan(), {
      async create(input) {
        payloads.push(input.payload as unknown as { notify: { recipient: string } });
        return input;
      },
    });

    expect(payloads).toHaveLength(4);
    for (const payload of payloads) expect(payload.notify.recipient).toBe('42');
  });
});
