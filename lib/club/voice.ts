import { gateway, transcribe } from 'ai';

// Telegram caps bot downloads at 20 MB, but Whisper through AI Gateway is
// charged per minute and a field voice note is short: refuse anything larger.
export const MAX_VOICE_BYTES = 5 * 1024 * 1024;
export const MAX_VOICE_SECONDS = 120;

const TELEGRAM_API = 'https://api.telegram.org';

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

type TelegramGetFileResult = {
  ok?: boolean;
  description?: string;
  result?: {
    file_path?: string;
    file_size?: number;
  };
};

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

  const fetchFn = deps.fetch ?? fetch;

  const fileResponse = await fetchFn(
    `${TELEGRAM_API}/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
  );
  if (!fileResponse.ok) {
    throw new VoiceNoteError(`getFile a échoué (HTTP ${fileResponse.status}).`);
  }

  const payload = (await fileResponse.json()) as TelegramGetFileResult;
  const filePath = payload.result?.file_path;
  if (!payload.ok || !filePath) {
    throw new VoiceNoteError('Réponse getFile invalide.');
  }

  if (payload.result?.file_size !== undefined && payload.result.file_size > MAX_VOICE_BYTES) {
    throw new VoiceNoteError(
      `Message vocal trop volumineux (${payload.result.file_size} octets, maximum ${MAX_VOICE_BYTES}).`,
    );
  }

  const downloadResponse = await fetchFn(`${TELEGRAM_API}/file/bot${token}/${filePath}`);
  if (!downloadResponse.ok) {
    throw new VoiceNoteError(`Téléchargement du vocal échoué (HTTP ${downloadResponse.status}).`);
  }

  const audio = new Uint8Array(await downloadResponse.arrayBuffer());
  if (audio.byteLength > MAX_VOICE_BYTES) {
    throw new VoiceNoteError(
      `Message vocal trop volumineux (${audio.byteLength} octets, maximum ${MAX_VOICE_BYTES}).`,
    );
  }

  const transcribeVoice = deps.transcribe ?? defaultTranscribe;
  const text = (await transcribeVoice(audio)).trim();
  if (!text) {
    throw new VoiceNoteError('La transcription du message vocal est vide.');
  }

  return text;
}
