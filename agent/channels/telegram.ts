import {
  defaultTelegramAuth,
  telegramChannel,
  type TelegramContext,
  type TelegramInboundResult,
  type TelegramMessage,
} from 'eve/channels/telegram';
import { isOrganizer } from '../../lib/club/subscribers';

export const DENIED_REPLY = 'Ce bot est réservé aux organisateurs du club.';

const START_PREFIX = 'Salut ! Ton identifiant Telegram est';
const START_SUFFIX = "Transmets-le à l'organisateur du club.";

function isStartCommand(text: string): boolean {
  return /^\/start(?:@[A-Za-z0-9_]+)?(?:\s|$)/iu.test(text.trim());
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

  if (!isOrganizer(userId, process.env.TELEGRAM_ORGANIZERS)) {
    // Hook for Task 11: pacer replies will be recorded here before this denial.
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
