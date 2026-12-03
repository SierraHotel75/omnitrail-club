import {
  defaultTelegramAuth,
  telegramChannel,
  type TelegramContext,
  type TelegramInboundResult,
  type TelegramMessage,
} from 'eve/channels/telegram';
import { recordPacerReply } from '../../lib/club/pacers';
import { isOrganizer, organizerId } from '../../lib/club/subscribers';

export const DENIED_REPLY = 'Ce bot est réservé aux organisateurs du club.';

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

const telegram = telegramChannel({
  botUsername: process.env.TELEGRAM_BOT_USERNAME,
  onMessage: onTelegramMessage,
});

export default telegram;
