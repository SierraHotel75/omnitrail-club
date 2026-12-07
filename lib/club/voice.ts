import { gateway, transcribe } from 'ai';
import { downloadTelegramFile, TelegramFileError } from './telegram-file';

// Telegram caps bot downloads at 20 MB, but Whisper through AI Gateway is
// charged per minute and a field voice note is short: refuse anything larger.
export const MAX_VOICE_BYTES = 5 * 1024 * 1024;
export const MAX_VOICE_SECONDS = 120;

export type VoiceTranscriptionDeps = {
  fetch?: typeof fetch;
  // Injected in tests; the default goes through AI Gateway with Whisper.
  transcribe?: (audio: Uint8Array) => Promise<string>;
  token?: string;
  durationSeconds?: number;
};

export class VoiceNoteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VoiceNoteError';
  }
}

// Keep the voice-note wording stable: callers and tests rely on these messages.
function voiceDownloadError(error: TelegramFileError): VoiceNoteError {
  switch (error.code) {
    case 'NO_TOKEN':
      return new VoiceNoteError(
        'TELEGRAM_BOT_TOKEN est absent : impossible de télécharger le message vocal.',
      );
    case 'GET_FILE_FAILED':
      return new VoiceNoteError(`getFile a échoué (HTTP ${error.details.status}).`);
    case 'INVALID_GET_FILE':
      return new VoiceNoteError('Réponse getFile invalide.');
    case 'TOO_LARGE':
      return new VoiceNoteError(
        `Message vocal trop volumineux (${error.details.fileSize} octets, maximum ${MAX_VOICE_BYTES}).`,
      );
    case 'DOWNLOAD_FAILED':
      return new VoiceNoteError(
        `Téléchargement du vocal échoué (HTTP ${error.details.status}).`,
      );
  }
}

async function defaultTranscribe(audio: Uint8Array): Promise<string> {
  const result = await transcribe({
    model: gateway.transcription('openai/whisper-1'),
    audio,
  });
  return result.text;
}

// Downloads a Telegram voice note and transcribes it through AI Gateway. The
// token is only ever placed in the Bot API URL: never log it or an error that
// embeds the request URL.
export async function transcribeTelegramVoice(
  fileId: string,
  deps: VoiceTranscriptionDeps = {},
): Promise<string> {
  const token = deps.token ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new VoiceNoteError(
      'TELEGRAM_BOT_TOKEN est absent : impossible de télécharger le message vocal.',
    );
  }

  if (deps.durationSeconds !== undefined && deps.durationSeconds > MAX_VOICE_SECONDS) {
    throw new VoiceNoteError(
      `Message vocal trop long (${deps.durationSeconds} s, maximum ${MAX_VOICE_SECONDS} s).`,
    );
  }

  let audio: Uint8Array;
  try {
    audio = await downloadTelegramFile(fileId, {
      fetch: deps.fetch,
      token,
      maxBytes: MAX_VOICE_BYTES,
    });
  } catch (error) {
    if (error instanceof TelegramFileError) throw voiceDownloadError(error);
    throw error;
  }

  const transcribeVoice = deps.transcribe ?? defaultTranscribe;
  const text = (await transcribeVoice(audio)).trim();
  if (!text) {
    throw new VoiceNoteError('La transcription du message vocal est vide.');
  }

  return text;
}
