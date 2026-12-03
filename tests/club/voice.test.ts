import { describe, expect, it, vi } from 'vitest';
import {
  MAX_VOICE_BYTES,
  MAX_VOICE_SECONDS,
  transcribeTelegramVoice,
} from '../../lib/club/voice';

const AUDIO = new Uint8Array([0x4f, 0x67, 0x67, 0x53]);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function audioResponse(bytes: Uint8Array = AUDIO): Response {
  return new Response(bytes, { status: 200 });
}

function fileFound(filePath = 'voice/file_1.oga', fileSize = AUDIO.byteLength): Response {
  return json({ ok: true, result: { file_path: filePath, file_size: fileSize } });
}

describe('transcribeTelegramVoice', () => {
  it('downloads the voice note and returns the trimmed transcript', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(fileFound())
      .mockResolvedValueOnce(audioResponse());
    const transcribeFn = vi.fn(async () => '  Salut le club, on part à 9 h ?  ');

    const text = await transcribeTelegramVoice('voice-1', {
      fetch: fetchFn as unknown as typeof fetch,
      transcribe: transcribeFn,
      token: 'secret-token',
    });

    expect(text).toBe('Salut le club, on part à 9 h ?');
    expect(transcribeFn).toHaveBeenCalledWith(AUDIO);
    expect(fetchFn.mock.calls[0][0]).toBe(
      'https://api.telegram.org/botsecret-token/getFile?file_id=voice-1',
    );
    expect(fetchFn.mock.calls[1][0]).toBe(
      'https://api.telegram.org/file/botsecret-token/voice/file_1.oga',
    );
  });

  it('rejects a voice note longer than the duration cap before any request', async () => {
    const fetchFn = vi.fn();

    await expect(
      transcribeTelegramVoice('voice-1', {
        durationSeconds: MAX_VOICE_SECONDS + 1,
        fetch: fetchFn as unknown as typeof fetch,
        token: 'secret-token',
      }),
    ).rejects.toThrow('trop long');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('rejects a file whose declared size is over the byte cap', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(fileFound('voice/file_1.oga', MAX_VOICE_BYTES + 1));

    await expect(
      transcribeTelegramVoice('voice-1', {
        fetch: fetchFn as unknown as typeof fetch,
        token: 'secret-token',
      }),
    ).rejects.toThrow('trop volumineux');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('rejects downloaded bytes over the byte cap', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(json({ ok: true, result: { file_path: 'voice/file_1.oga' } }))
      .mockResolvedValueOnce(audioResponse(new Uint8Array(MAX_VOICE_BYTES + 1)));

    await expect(
      transcribeTelegramVoice('voice-1', {
        fetch: fetchFn as unknown as typeof fetch,
        token: 'secret-token',
      }),
    ).rejects.toThrow('trop volumineux');
  });

  it('rejects an empty transcript', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(fileFound())
      .mockResolvedValueOnce(audioResponse());

    await expect(
      transcribeTelegramVoice('voice-1', {
        fetch: fetchFn as unknown as typeof fetch,
        transcribe: vi.fn(async () => '   '),
        token: 'secret-token',
      }),
    ).rejects.toThrow('vide');
  });

  it('fails without a token and never exposes it', async () => {
    await expect(
      transcribeTelegramVoice('voice-1', { token: '' }),
    ).rejects.toThrow('TELEGRAM_BOT_TOKEN');
  });

  it('rejects an invalid getFile response', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json({ ok: true, result: {} }));

    await expect(
      transcribeTelegramVoice('voice-1', {
        fetch: fetchFn as unknown as typeof fetch,
        token: 'secret-token',
      }),
    ).rejects.toThrow('getFile invalide');
  });

  it('rejects a failed getFile HTTP call', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json({ ok: false }, 500));

    await expect(
      transcribeTelegramVoice('voice-1', {
        fetch: fetchFn as unknown as typeof fetch,
        token: 'secret-token',
      }),
    ).rejects.toThrow('HTTP 500');
  });
});
