import { createMemoryState } from '@chat-adapter/state-memory';
import { createWhatsAppAdapter } from '@chat-adapter/whatsapp';
import type { Message, Thread } from 'chat';
import { chatSdkChannel, messageContentOf } from 'eve/channels/chat-sdk';
import { recordPacerReply } from '../../lib/club/pacers';
import { isOrganizer, organizerId } from '../../lib/club/subscribers';

const DENIED_REPLY = 'Ce bot est réservé aux organisateurs du club.';

// The build evaluates this module even when Telegram is the active channel, and
// the adapter throws on a missing key. An unguessable per-process value keeps the
// webhook closed: no signature or verify token can match it.
const missing = crypto.randomUUID();
const env = (name: string) => process.env[name] || missing;

function organizerAuth(message: Message) {
  return {
    authenticator: 'whatsapp',
    principalType: 'user' as const,
    principalId: message.author.userId,
    attributes: {},
  };
}

export const { bot, channel, send } = chatSdkChannel({
  userName: 'OmniTrail Club',
  adapters: {
    whatsapp: createWhatsAppAdapter({
      accessToken: env('WHATSAPP_ACCESS_TOKEN'),
      appSecret: env('WHATSAPP_APP_SECRET'),
      phoneNumberId: env('WHATSAPP_PHONE_NUMBER_ID'),
      verifyToken: env('WHATSAPP_VERIFY_TOKEN'),
    }),
  },
  // shortcut: memory state loses subscriptions on restart; use Redis/Upstash before real users
  state: createMemoryState(),
  streaming: false,
  resolveInputAuth: (event) => ({
    authenticator: 'whatsapp',
    principalType: 'user',
    principalId: event.user?.userId ?? 'unknown',
    attributes: {},
  }),
});

async function notifyOrganizer(
  senderId: string,
  thread: Thread,
  summary: string,
): Promise<void> {
  const organizer = organizerId('whatsapp');
  if (!organizer) return;
  if (organizer === senderId) {
    await thread.post(summary);
    return;
  }

  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!phoneNumberId) return;
  await bot.thread(`whatsapp:${phoneNumberId}:${organizer}`).post(summary);
}

async function handleMessage(
  thread: Thread,
  message: Message,
  subscribe = false,
): Promise<void> {
  // Before the organizer check: an organizer may also be a pacer.
  const pacerReply = await recordPacerReply(message.author.userId, message.text ?? '');
  if (pacerReply) {
    await thread.post(pacerReply.reply);
    await notifyOrganizer(message.author.userId, thread, pacerReply.organizerSummary);
    return;
  }

  if (!isOrganizer(message.author.userId, process.env.CLUB_ORGANIZERS)) {
    await thread.post(DENIED_REPLY);
    return;
  }
  if (subscribe) await thread.subscribe();
  await send(messageContentOf(message), {
    thread,
    idempotencyKey: message.id,
    auth: organizerAuth(message),
  });
}

bot.onNewMention((thread, message) => handleMessage(thread, message, true));
bot.onSubscribedMessage((thread, message) => handleMessage(thread, message));

export default channel;
