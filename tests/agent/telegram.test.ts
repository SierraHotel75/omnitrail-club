import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelegramChatType, TelegramContext, TelegramMessage } from 'eve/channels/telegram';
import outingChecks, { afterPublish } from '../../agent/schedules/outing-checks';
import publishOutingTool from '../../agent/tools/publish_outing';
import telegram, {
  DECLINED_REPLY,
  DENIED_REPLY,
  GPX_INVALID_REPLY,
  onTelegramMessage,
  onTelegramReply,
  VOICE_FALLBACK_REPLY,
} from '../../agent/channels/telegram';
import { activeChannel, sendTo } from '../../lib/club/channel';
import { setDepsForTests, type ClubDeps } from '../../lib/club/deps';
import { decimal } from '../../lib/club/format';
import { MAX_GPX_BYTES } from '../../lib/club/gpxDocument';
import { LOOP_OF } from '../../lib/club/pace';
import type { GroupPace, LoopPlan, OutingPlan } from '../../lib/club/planner';
import { resetPublishStateForTests, setSenderForTests } from '../../lib/club/publish';
import {
  getGpx,
  resetPacerStateForTests,
  resetStoreForTests,
  savePacerRequests,
  savePlan,
} from '../../lib/club/store';
import type { GroupId } from '../../lib/club/types';
import { parseGpxContent } from '../../lib/omnitrail/gpxParser';
import { analyzeTrack } from '../../lib/omnitrail/trackAnalyzer';

const voice = vi.hoisted(() => ({ transcribeTelegramVoice: vi.fn() }));
const events = vi.hoisted(() => ({
  calls: vi.fn((_view: unknown, _filter?: { name?: string }) => [] as unknown[]),
  interactions: vi.fn((_view?: unknown) => [] as unknown[]),
}));

vi.mock('eve/events', () => ({ calls: events.calls, interactions: events.interactions }));

vi.mock('../../lib/club/voice', () => ({
  transcribeTelegramVoice: voice.transcribeTelegramVoice,
}));

const ENV_KEYS = [
  'CLUB_CHANNEL',
  'CLUB_SUBSCRIBERS',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_ORGANIZERS',
  'TELEGRAM_SUBSCRIBERS',
] as const;

const fixturePath = fileURLToPath(new URL('../fixtures/loop-10km.gpx', import.meta.url));
const fixtureGpx = readFileSync(fixturePath, 'utf8');
const fixturePoints = parseGpxContent(fixtureGpx);
const fixtureStats = analyzeTrack(fixturePoints);

let previousEnv: Record<string, string | undefined>;

beforeEach(() => {
  previousEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  voice.transcribeTelegramVoice.mockReset();
  events.calls.mockReset();
  events.calls.mockReturnValue([]);
  events.interactions.mockReset();
  events.interactions.mockReturnValue([]);
  resetPacerStateForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  setDepsForTests(null);
  resetPublishStateForTests();
  resetPacerStateForTests();
  resetStoreForTests();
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

function voiceMessage(
  userId: string,
  duration = 12,
  chatType: TelegramChatType = 'private',
): TelegramMessage {
  return {
    ...telegramMessage(userId, '', chatType),
    raw: { voice: { file_id: `voice-${userId}`, duration } },
  };
}

function gpxMessage(
  userId: string,
  caption = '',
  fileName = 'sortie.gpx',
  fileSize = fixtureGpx.length,
  chatType: TelegramChatType = 'private',
): TelegramMessage {
  return {
    ...telegramMessage(userId, '', chatType),
    caption,
    raw: {
      document: {
        file_id: `document-${userId}`,
        file_name: fileName,
        file_size: fileSize,
      },
    },
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function telegramFetch(gpx = fixtureGpx, declaredSize = gpx.length) {
  return vi
    .fn()
    .mockResolvedValueOnce(
      json({ ok: true, result: { file_path: 'documents/sortie.gpx', file_size: declaredSize } }),
    )
    .mockResolvedValueOnce(new Response(gpx, { status: 200 }));
}

function gpxDeps(distanceM: number): ClubDeps {
  return {
    planner: {} as never,
    transit: {
      findStations: async () => [],
      checkJourney: async () => ({ status: 'ok', disruptions: [], boardings: [] }),
      nearestStation: async () => ({
        station: {
          id: 'stop_area:SNCF:1',
          name: 'Chantilly - Gouvieux',
          lat: fixturePoints[0].lat,
          lon: fixturePoints[0].lon,
        },
        distanceM,
      }),
    },
    weather: {} as never,
    pacers: {} as never,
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

  it('transcribes an organizer voice note and hands the text to the model', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42';
    voice.transcribeTelegramVoice.mockResolvedValue('On part à 9 h samedi ?');
    const { ctx, sendMessage } = fakeContext();
    const message = voiceMessage('42');

    const result = await onTelegramMessage(ctx, message);

    expect(voice.transcribeTelegramVoice).toHaveBeenCalledWith('voice-42', {
      durationSeconds: 12,
    });
    expect(sendMessage).toHaveBeenCalledWith(
      "🎙️ J'ai compris : « On part à 9 h samedi ? »",
    );
    expect(result?.auth?.principalId).toBe('telegram:42');
    // eve builds the model turn from this object after the hook, so the
    // transcript must replace the empty voice-note text.
    expect(message.text).toBe('On part à 9 h samedi ?');
    expect(message.raw).toEqual({ voice: { file_id: 'voice-42', duration: 12 } });
  });

  it('falls back to text when the transcription fails', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42';
    voice.transcribeTelegramVoice.mockRejectedValue(new Error('transcription failed'));
    const { ctx, sendMessage } = fakeContext();

    const result = await onTelegramMessage(ctx, voiceMessage('42'));

    expect(result).toBeNull();
    expect(sendMessage).toHaveBeenCalledWith(VOICE_FALLBACK_REPLY);
  });

  it('falls back to text when the voice note is too large', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42';
    voice.transcribeTelegramVoice.mockRejectedValue(
      new Error('Message vocal trop volumineux'),
    );
    const { ctx, sendMessage } = fakeContext();

    const result = await onTelegramMessage(ctx, voiceMessage('42'));

    expect(result).toBeNull();
    expect(sendMessage).toHaveBeenCalledWith(VOICE_FALLBACK_REPLY);
  });

  it('denies a stranger voice note without transcribing it', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42';
    const { ctx, sendMessage } = fakeContext();

    const result = await onTelegramMessage(ctx, voiceMessage('99'));

    expect(result).toBeNull();
    expect(sendMessage).toHaveBeenCalledWith(DENIED_REPLY);
    expect(voice.transcribeTelegramVoice).not.toHaveBeenCalled();
  });

  it('records a pacer OUI sent as a voice note before the organizer check', async () => {
    await savePacerRequests('plan-voice', {
      date: '2026-12-05',
      station: 'Paris Gare de Lyon',
      requests: {
        '333': { pacer: 'Chloé', group: 'discovery', answer: 'pending' },
      },
    });
    voice.transcribeTelegramVoice.mockResolvedValue('Oui');
    const { ctx, sendMessage } = fakeContext();

    const result = await onTelegramMessage(ctx, voiceMessage('333'));

    expect(result).toBeNull();
    expect(voice.transcribeTelegramVoice).toHaveBeenCalledWith('voice-333', {
      durationSeconds: 12,
    });
    expect(sendMessage).toHaveBeenCalledWith("Merci, c'est noté !");
  });

  it('stores an organizer GPX and hands the model its distance, D+ and nearest station', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42';
    process.env.TELEGRAM_BOT_TOKEN = 'secret-token';
    const fetchFn = telegramFetch();
    vi.stubGlobal('fetch', fetchFn);
    setDepsForTests(gpxDeps(0));
    const { ctx, sendMessage } = fakeContext();
    const message = gpxMessage('42');

    const result = await onTelegramMessage(ctx, message);

    expect(result?.auth?.principalId).toBe('telegram:42');
    expect(sendMessage).not.toHaveBeenCalled();
    expect(fetchFn.mock.calls[0][0]).toBe(
      'https://api.telegram.org/botsecret-token/getFile?file_id=document-42',
    );
    expect(fetchFn.mock.calls[1][0]).toBe(
      'https://api.telegram.org/file/botsecret-token/documents/sortie.gpx',
    );

    const id = /id ([0-9a-f-]{36})/u.exec(message.text)?.[1];
    expect(id).toBeDefined();
    expect(await getGpx(id as string)).toBe(fixtureGpx);
    expect(message.text).toContain(
      `[GPX reçu : id ${id}, ${decimal(fixtureStats.totalDistanceMeters / 1000)} km, ` +
        `D+ ${Math.round(fixtureStats.totalElevationGain)} m, ` +
        'départ à 0 m de la gare Chantilly - Gouvieux',
    );
    expect(message.raw).toHaveProperty('document');
  });

  it('appends the organizer caption to the GPX line', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42';
    process.env.TELEGRAM_BOT_TOKEN = 'secret-token';
    vi.stubGlobal('fetch', telegramFetch());
    setDepsForTests(gpxDeps(350));
    const { ctx } = fakeContext();
    const message = gpxMessage('42', 'On part samedi à 9 h');

    await onTelegramMessage(ctx, message);

    expect(message.text).toContain('départ à 350 m de la gare Chantilly - Gouvieux');
    expect(message.text.endsWith('\nOn part samedi à 9 h')).toBe(true);
  });

  it('refuses an unreadable, too small or oversized GPX in one sentence, without a turn', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42';
    process.env.TELEGRAM_BOT_TOKEN = 'secret-token';

    const cases = [
      // Not parseable as GPX.
      { gpx: 'ceci n’est pas un gpx', fileSize: 20 },
      // Only one track point.
      {
        gpx:
          '<?xml version="1.0"?><gpx><trk><trkseg>' +
          '<trkpt lat="49.2" lon="2.4"><ele>50</ele></trkpt>' +
          '</trkseg></trk></gpx>',
        fileSize: 120,
      },
      // Declared size over the cap.
      { gpx: fixtureGpx, fileSize: MAX_GPX_BYTES + 1 },
    ];

    for (const testCase of cases) {
      const fetchFn = telegramFetch(testCase.gpx, testCase.fileSize);
      vi.stubGlobal('fetch', fetchFn);
      setDepsForTests(gpxDeps(0));
      const { ctx, sendMessage } = fakeContext();

      const result = await onTelegramMessage(
        ctx,
        gpxMessage('42', '', 'sortie.gpx', testCase.fileSize),
      );

      expect(result).toBeNull();
      expect(sendMessage).toHaveBeenCalledWith(GPX_INVALID_REPLY);
      if (testCase.fileSize > MAX_GPX_BYTES) {
        expect(fetchFn).toHaveBeenCalledTimes(1);
      }
    }
  });

  it('denies a stranger GPX without downloading the file', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42';
    process.env.TELEGRAM_BOT_TOKEN = 'secret-token';
    const fetchFn = telegramFetch();
    vi.stubGlobal('fetch', fetchFn);
    setDepsForTests(gpxDeps(0));
    const { ctx, sendMessage } = fakeContext();

    const result = await onTelegramMessage(ctx, gpxMessage('99'));

    expect(result).toBeNull();
    expect(sendMessage).toHaveBeenCalledWith(DENIED_REPLY);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('flags a start more than 2 km from any station and still names the nearest', async () => {
    process.env.TELEGRAM_ORGANIZERS = '42';
    process.env.TELEGRAM_BOT_TOKEN = 'secret-token';
    vi.stubGlobal('fetch', telegramFetch());
    setDepsForTests(gpxDeps(3200));
    const { ctx } = fakeContext();
    const message = gpxMessage('42');

    const result = await onTelegramMessage(ctx, message);

    expect(result?.auth?.principalId).toBe('telegram:42');
    expect(message.text).toContain('départ à 3,2 km de la gare Chantilly - Gouvieux');
    expect(message.text).toContain('plus de 2 km');
  });
});

describe('GPX instructions', () => {
  it('tells the model to plan with the received GPX and ask for the date', () => {
    const instructions = readFileSync(
      fileURLToPath(new URL('../../agent/instructions.md', import.meta.url)),
      'utf8',
    );

    expect(instructions).toContain('[GPX reçu');
    expect(instructions).toContain('customGpxId');
    expect(instructions).toMatch(/demande[^.]*date/iu);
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

describe('onTelegramReply', () => {
  // eve sends replies without parse_mode: Markdown bold would show raw `**`.
  it('posts the reply without Markdown bold markers', async () => {
    const post = vi.fn(async () => ({ id: '1' }));
    const ctx = { channel: { telegram: { post } } } as unknown as Parameters<typeof onTelegramReply>[1];
    const event = {
      data: { kind: 'text', phase: 'reply', value: '**Boucle Principale — 18 km**\n🚰 Eau' },
    } as unknown as Parameters<typeof onTelegramReply>[0];

    await onTelegramReply(event, ctx);

    expect(post).toHaveBeenCalledWith('Boucle Principale — 18 km\n🚰 Eau');
  });

  it('posts nothing for narration', async () => {
    const post = vi.fn(async () => ({ id: '1' }));
    const ctx = { channel: { telegram: { post } } } as unknown as Parameters<typeof onTelegramReply>[1];
    const event = {
      data: { kind: 'text', phase: 'narration', value: 'Je cherche la gare' },
    } as unknown as Parameters<typeof onTelegramReply>[0];

    await onTelegramReply(event, ctx);

    expect(post).not.toHaveBeenCalled();
  });

  // The cheap model guesses a cause after Deny ("les pacers ne sont pas
  // disponibles"): the channel answers a refusal with a fixed sentence.
  function afterDeny(outcome: string | undefined = 'declined') {
    const post = vi.fn(async () => ({ id: '1' }));
    const state: Record<string, unknown> = {};
    events.interactions.mockReturnValue([{ interactionId: 'i1', outcome }]);
    const ctx = { channel: { telegram: { post }, state }, view: {} } as unknown as Parameters<typeof onTelegramReply>[1];
    const reply = (partId: string, turnId = 't1') =>
      onTelegramReply(
        {
          data: { partId, kind: 'text', phase: 'reply', value: 'Les pacers ne sont pas disponibles.' },
          scope: { turnId },
        } as unknown as Parameters<typeof onTelegramReply>[0],
        ctx,
      );
    return { post, reply };
  }

  it('answers a Deny with the fixed sentence, not the model text', async () => {
    const { post, reply } = afterDeny();
    await reply('p1');
    expect(post).toHaveBeenCalledWith(DECLINED_REPLY);
  });

  it('posts the fixed sentence once when the model writes several replies', async () => {
    const { post, reply } = afterDeny();
    await reply('p1');
    await reply('p2');
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('posts the model text again in the next turn', async () => {
    const { post, reply } = afterDeny();
    await reply('p1', 't1');
    await reply('p2', 't2');
    expect(post).toHaveBeenLastCalledWith('Les pacers ne sont pas disponibles.');
  });

  it('posts the model text when the newest interaction was approved', async () => {
    const { post, reply } = afterDeny('accepted');
    await reply('p1');
    expect(post).toHaveBeenCalledWith('Les pacers ne sont pas disponibles.');
  });
});

describe('onTelegramReply transit message', () => {
  const TRANSIT_MESSAGE =
    '🚆 Aller : arrivée 9 h 00 (départ 8 h 30)\n' +
    'Montées possibles (quai affiché en gare) :\n' +
    '• **Paris Gare de Lyon** — 8 h 45';
  const PLAIN_TRANSIT = TRANSIT_MESSAGE.replace(/\*\*/gu, '');

  function transitCall(output: unknown = { message: TRANSIT_MESSAGE }) {
    return { callId: 'c1', name: 'check_transit', output, state: 'settled' };
  }

  function planCall() {
    return { callId: 'c2', name: 'plan_outing', output: {}, state: 'settled' };
  }

  // Only the name filter matters in the mock: eve itself filters by turn.
  function givenCalls(byName: Record<string, unknown[]> = {}) {
    events.calls.mockImplementation((_view, filter) =>
      filter?.name ? (byName[filter.name] ?? []) : Object.values(byName).flat(),
    );
  }

  function replyContext() {
    const post = vi.fn(async () => ({ id: '1' }));
    const state: Record<string, unknown> = {};
    const ctx = {
      channel: { telegram: { post }, state },
      view: {},
    } as unknown as Parameters<typeof onTelegramReply>[1];
    const reply = (value: string, turnId = 't1') =>
      onTelegramReply(
        {
          data: { partId: 'p1', kind: 'text', phase: 'reply', value },
          scope: { turnId },
        } as unknown as Parameters<typeof onTelegramReply>[0],
        ctx,
      );
    return { post, reply };
  }

  // The model drops the "Montées possibles" line when it rewords the tool
  // result, so the channel posts the tool's ready-made message itself.
  it('posts the check_transit message instead of the model text', async () => {
    givenCalls({ check_transit: [transitCall()] });
    const { post, reply } = replyContext();

    await reply('Le train part à 8 h 30 et arrive à 9 h 00.');

    expect(post).toHaveBeenCalledWith(PLAIN_TRANSIT);
  });

  it('posts the check_transit message once per turn', async () => {
    givenCalls({ check_transit: [transitCall()] });
    const { post, reply } = replyContext();

    await reply('Un premier texte.');
    await reply('Un second texte.');

    expect(post).toHaveBeenCalledTimes(1);
  });

  it('keeps the model text when the turn also planned an outing', async () => {
    givenCalls({ check_transit: [transitCall()], plan_outing: [planCall()] });
    const { post, reply } = replyContext();

    await reply('Voici le plan de la sortie.');

    expect(post).toHaveBeenCalledWith('Voici le plan de la sortie.');
  });

  it('keeps the model text when no tool call was made', async () => {
    givenCalls();
    const { post, reply } = replyContext();

    await reply('Voici le plan de la sortie.');

    expect(post).toHaveBeenCalledWith('Voici le plan de la sortie.');
  });

  it('keeps the model text when the call output has no message', async () => {
    givenCalls({ check_transit: [transitCall({ status: 'no_journey' })] });
    const { post, reply } = replyContext();

    await reply('Aucun train ne convient.');

    expect(post).toHaveBeenCalledWith('Aucun train ne convient.');
  });

  it('uses the last check_transit message', async () => {
    givenCalls({
      check_transit: [transitCall({ message: 'Premier' }), transitCall({ message: 'Dernier' })],
    });
    const { post, reply } = replyContext();

    await reply('Je récapitule.');

    expect(post).toHaveBeenCalledWith('Dernier');
  });

  it('answers a Deny with the fixed sentence even after check_transit', async () => {
    givenCalls({ check_transit: [transitCall()] });
    events.interactions.mockReturnValue([{ interactionId: 'i1', outcome: 'declined' }]);
    const { post, reply } = replyContext();

    await reply('Le train part à 8 h 30 et arrive à 9 h 00.');

    expect(post).toHaveBeenCalledWith(DECLINED_REPLY);
    expect(post).not.toHaveBeenCalledWith(PLAIN_TRANSIT);
  });
});
