import {
  defaultTelegramAuth,
  telegramChannel,
  type TelegramChannelEvents,
  type TelegramContext,
  type TelegramInboundResult,
  type TelegramMessage,
} from 'eve/channels/telegram';
import { calls, interactions } from 'eve/events';
import { getDeps } from '../../lib/club/deps';
import { decimal } from '../../lib/club/format';
import { downloadOrganizerGpx } from '../../lib/club/gpxDocument';
import { recordPacerReply } from '../../lib/club/pacers';
import { findPendingRequestFor, saveGpx } from '../../lib/club/store';
import { isOrganizer, organizerId } from '../../lib/club/subscribers';
import { transcribeTelegramVoice } from '../../lib/club/voice';
import { analyzeTrack, defaultRunnerProfile } from '../../lib/omnitrail/trackAnalyzer';

export const DENIED_REPLY = 'Ce bot est réservé aux organisateurs du club.';
export const DECLINED_REPLY = "D'accord, je n'ai rien envoyé. Que veux-tu changer ?";
export const VOICE_FALLBACK_REPLY =
  "Je n'ai pas pu écouter ce vocal, tu peux l'écrire ?";
export const GPX_INVALID_REPLY =
  "Je n'ai pas pu lire ce fichier GPX (illisible, moins de 2 points ou plus de 2 Mo) : envoie un GPX valide.";

const MAX_STATION_DISTANCE_M = 2000;

const START_PREFIX = 'Salut ! Ton identifiant Telegram est';
const START_SUFFIX = "Transmets-le à l'organisateur du club.";

function isStartCommand(text: string): boolean {
  return /^\/start(?:@[A-Za-z0-9_]+)?(?:\s|$)/iu.test(text.trim());
}

// onMessage has no ctx.to: the Bot API reaches another chat through request.
async function notifyOrganizer(
  ctx: TelegramContext,
  senderId: string,
  summary: string,
): Promise<void> {
  const organizer = organizerId('telegram');
  if (!organizer) return;
  if (organizer === senderId) {
    await ctx.telegram.sendMessage(summary);
    return;
  }
  await ctx.telegram.request('sendMessage', { chat_id: organizer, text: summary });
}

type VoiceNote = {
  fileId: string;
  duration?: number;
};

// eve parses documents and photos, not voice notes: read the Bot API message
// itself, which still carries `voice`.
function voiceNoteOf(message: TelegramMessage): VoiceNote | null {
  const voice = message.raw.voice;
  if (typeof voice !== 'object' || voice === null) return null;

  const { file_id: fileId, duration } = voice as {
    file_id?: unknown;
    duration?: unknown;
  };
  if (typeof fileId !== 'string' || fileId.length === 0) return null;

  return typeof duration === 'number' ? { fileId, duration } : { fileId };
}

type GpxDocument = {
  fileId: string;
};

// eve parses documents, but the GPX itself is only downloaded for an organizer.
function gpxDocumentOf(message: TelegramMessage): GpxDocument | null {
  const document = message.raw.document;
  if (typeof document !== 'object' || document === null) return null;

  const { file_id: fileId, file_name: fileName } = document as {
    file_id?: unknown;
    file_name?: unknown;
  };
  if (typeof fileId !== 'string' || fileId.length === 0) return null;
  if (typeof fileName !== 'string' || !/\.gpx$/iu.test(fileName.trim())) return null;

  return { fileId };
}

function distanceFromStart(distanceM: number): string {
  if (distanceM < 1000) return `${Math.round(distanceM / 10) * 10} m`;
  return `${decimal(distanceM / 1000)} km`;
}

// The organizer's own track becomes the main loop. The model receives one line
// with everything plan_outing needs, then the caption as the rest of the turn.
async function handleGpxDocument(
  ctx: TelegramContext,
  userId: string,
  message: TelegramMessage,
  document: GpxDocument,
): Promise<TelegramInboundResult> {
  // Refuse strangers before spending a download on their file.
  if (!isOrganizer(userId, process.env.TELEGRAM_ORGANIZERS)) {
    await ctx.telegram.sendMessage(DENIED_REPLY);
    return null;
  }

  let gpx;
  try {
    gpx = await downloadOrganizerGpx(document.fileId);
  } catch {
    await ctx.telegram.sendMessage(GPX_INVALID_REPLY);
    return null;
  }

  const id = crypto.randomUUID();
  await saveGpx(id, gpx.content);

  const stats = analyzeTrack(gpx.points, defaultRunnerProfile);
  const nearest = await getDeps().transit.nearestStation(gpx.points[0]);
  let startNote = '';
  if (nearest) {
    const far =
      nearest.distanceM > MAX_STATION_DISTANCE_M ? ' — plus de 2 km de toute gare' : '';
    startNote =
      `, départ à ${distanceFromStart(nearest.distanceM)} de la gare ${nearest.station.name} ` +
      `(id ${nearest.station.id}, lat ${nearest.station.lat}, lon ${nearest.station.lon})${far}`;
  }

  const line =
    `[GPX reçu : id ${id}, ${decimal(stats.totalDistanceMeters / 1000)} km, ` +
    `D+ ${Math.round(stats.totalElevationGain)} m${startNote}]`;
  const caption = message.caption?.trim() ?? '';
  (message as { text: string }).text = caption ? `${line}\n${caption}` : line;

  return { auth: defaultTelegramAuth(message) };
}

// A voice note is transcribed before any other rule, then handled exactly like
// the text the organizer would have typed.
async function handleVoiceNote(
  ctx: TelegramContext,
  userId: string,
  message: TelegramMessage,
  voice: VoiceNote,
): Promise<TelegramInboundResult> {
  const organizer = isOrganizer(userId, process.env.TELEGRAM_ORGANIZERS);

  // Strangers must not cause a transcription (no spend). A pacer with a pending
  // request is the one exception: their OUI/NON is read from the transcript.
  if (!organizer && !(await findPendingRequestFor(userId))) {
    await ctx.telegram.sendMessage(DENIED_REPLY);
    return null;
  }

  let transcript: string;
  try {
    transcript = await transcribeTelegramVoice(voice.fileId, {
      durationSeconds: voice.duration,
    });
  } catch {
    await ctx.telegram.sendMessage(VOICE_FALLBACK_REPLY);
    return null;
  }

  await ctx.telegram.sendMessage(`🎙️ J'ai compris : « ${transcript} »`);

  // Same order as text: a pacer OUI/NON is recorded before the organizer check.
  const pacerReply = await recordPacerReply(userId, transcript);
  if (pacerReply) {
    await ctx.telegram.sendMessage(pacerReply.reply);
    await notifyOrganizer(ctx, userId, pacerReply.organizerSummary);
    return null;
  }

  if (!organizer) {
    await ctx.telegram.sendMessage(DENIED_REPLY);
    return null;
  }

  // A context-only result never opens a turn: eve normalizes the empty message
  // away and `opensTurn` stays false. The message object returned by the parser
  // is the one eve builds the turn from after this hook, so rewrite its text in
  // place (it is a plain object) and the model receives the transcript as the
  // organizer's message. `raw` keeps the original Bot API update.
  (message as { text: string }).text = transcript;
  return { auth: defaultTelegramAuth(message) };
}

// Shortcut: WhatsApp answering /start would need a Meta template; Telegram lets
// us reply directly from the inbound hook, before any model turn.
export async function onTelegramMessage(
  ctx: TelegramContext,
  message: TelegramMessage,
): Promise<TelegramInboundResult> {
  // Only private chats are handled; group traffic is ignored entirely.
  if (message.chat.type !== 'private') return null;
  const userId = message.from?.id;
  if (!userId) return null;

  if (isStartCommand(message.text)) {
    await ctx.telegram.sendMessage(`${START_PREFIX} ${userId}. ${START_SUFFIX}`);
    return null;
  }

  const voice = voiceNoteOf(message);
  if (voice) return handleVoiceNote(ctx, userId, message, voice);

  const gpx = gpxDocumentOf(message);
  if (gpx) return handleGpxDocument(ctx, userId, message, gpx);

  // Before the organizer check: the demo uses one account as organizer and
  // pacer, and its OUI/NON must be recorded rather than sent to the model.
  const pacerReply = await recordPacerReply(userId, message.text ?? '');
  if (pacerReply) {
    await ctx.telegram.sendMessage(pacerReply.reply);
    await notifyOrganizer(ctx, userId, pacerReply.organizerSummary);
    return null;
  }

  if (!isOrganizer(userId, process.env.TELEGRAM_ORGANIZERS)) {
    await ctx.telegram.sendMessage(DENIED_REPLY);
    return null;
  }

  return { auth: defaultTelegramAuth(message) };
}

// eve sends replies without parse_mode, so Markdown bold would show raw `**`
// even when the model is told to write plain text. Same rule as eve's default
// handler: only a non-empty reply-phase text is posted.
// After Deny the model guesses a cause ("les pacers ne sont pas disponibles")
// whatever the instructions say. The newest interaction being declined means
// this reply answers the Deny: post the fixed sentence once, and drop the
// model's other replies of that turn. `answeredDeny` lives in the channel
// state, which eve saves with the step.
// Same reason for check_transit: told to relay `message` verbatim, the model
// rewrites it and drops the boarding line. Post the tool's message instead,
// once per turn, unless the turn also planned an outing.
type ReplyMark = {
  answeredDeny?: { interactionId: string; turnId?: string };
  answeredTransit?: { turnId?: string };
};

// eve sends replies without parse_mode, so Markdown bold would show raw `**`
// even when the model is told to write plain text.
function plainText(value: string): string {
  return value.replace(/\*\*(.+?)\*\*/gsu, '$1');
}

function transitMessageOf(output: unknown): string | null {
  if (typeof output !== 'object' || output === null) return null;
  const message = (output as { message?: unknown }).message;
  return typeof message === 'string' && message.length > 0 ? message : null;
}

export const onTelegramReply: NonNullable<TelegramChannelEvents['content.completed']> = async (
  { data, scope },
  { channel, view },
) => {
  if (data.kind !== 'text' || data.phase !== 'reply') return;
  if (typeof data.value !== 'string' || data.value.length === 0) return;

  const state = channel.state as ReplyMark;
  const last = interactions(view).at(-1);
  if (last?.outcome === 'declined') {
    const mark = state.answeredDeny;
    if (mark?.interactionId !== last.interactionId) {
      state.answeredDeny = { interactionId: last.interactionId, turnId: scope?.turnId };
      await channel.telegram.post(DECLINED_REPLY);
      return;
    }
    if (mark.turnId === scope?.turnId) return;
  }

  const turnId = scope?.turnId;
  // Without a turn id the filter would match the whole session.
  const planned = !turnId || calls(view, { name: 'plan_outing', turnId }).length > 0;
  const transitMessage = planned
    ? null
    : calls(view, { name: 'check_transit', turnId })
        .map((call) => transitMessageOf(call.output))
        .filter((message): message is string => message !== null)
        .at(-1);
  if (transitMessage) {
    if (state.answeredTransit?.turnId === turnId) return;
    state.answeredTransit = { turnId };
    await channel.telegram.post(plainText(transitMessage));
    return;
  }

  await channel.telegram.post(plainText(data.value));
};

const telegram = telegramChannel({
  botUsername: process.env.TELEGRAM_BOT_USERNAME,
  onMessage: onTelegramMessage,
  events: { 'content.completed': onTelegramReply },
});

export default telegram;
