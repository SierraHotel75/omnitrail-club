import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendText } from '../../lib/club/publish';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('sendText on Telegram', () => {
  // to(telegram).send would hand the announcement to the model inside the member's
  // chat session, which may paraphrase it or post nothing: the text must go out as is.
  it('posts the announcement verbatim through the Bot API, without an agent session', async () => {
    vi.stubEnv('CLUB_CHANNEL', 'telegram');
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
    const fetchFn = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    vi.stubGlobal('fetch', fetchFn);
    const to = vi.fn();

    await sendText({ to } as never, '42', '🏃 Sortie dimanche à Chantilly');

    expect(to).not.toHaveBeenCalled();
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.telegram.org/botbot-token/sendMessage');
    expect(JSON.parse(String(init.body))).toEqual({
      chat_id: '42',
      text: '🏃 Sortie dimanche à Chantilly',
    });
  });
});
