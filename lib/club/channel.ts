import type { ToolContext } from 'eve/tools';
import { ClubError } from './types';

export type ClubChannel = 'telegram' | 'whatsapp';

// Minimal context shared by tool executors and schedule runs: both expose the
// same `to(channel, target).send(...)` cross-channel call.
export type ChannelContext = { readonly to: ToolContext['to'] };

export function activeChannel(env: string | undefined = process.env.CLUB_CHANNEL): ClubChannel {
  return env?.trim().toLowerCase() === 'whatsapp' ? 'whatsapp' : 'telegram';
}

// Telegram is native to eve: a chatId target starts a proactive session there.
async function sendThroughTelegram(
  ctx: ChannelContext,
  recipient: string,
  text: string,
): Promise<void> {
  const { default: telegram } = await import('../../agent/channels/telegram');
  await ctx.to(telegram, { chatId: recipient }).send(text, { auth: null });
}

// The WhatsApp adapter's thread id is whatsapp:{phoneNumberId}:{userWaId}.
async function sendThroughWhatsApp(
  ctx: ChannelContext,
  recipient: string,
  text: string,
): Promise<void> {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!phoneNumberId) {
    throw new ClubError(
      'MISSING_ENV',
      'WHATSAPP_PHONE_NUMBER_ID est absente : impossible d’envoyer le message WhatsApp.',
    );
  }
  const { default: whatsapp } = await import('../../agent/channels/whatsapp');
  await ctx
    .to(whatsapp, { adapterName: 'whatsapp', threadId: `whatsapp:${phoneNumberId}:${recipient}` })
    .send(text, { auth: null });
}

// Straight Bot API call for texts that must reach the member as written:
// to(telegram).send hands its text to the model inside the member's open chat
// session, which may rephrase it or post nothing. The token stays out of errors.
export async function sendTelegramText(
  chatId: string,
  text: string,
  deps: { token?: string; fetch?: typeof fetch } = {},
): Promise<void> {
  const token = deps.token ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN est absent : message non envoyé.');
  const response = await (deps.fetch ?? fetch)(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  if (!response.ok) throw new Error(`Telegram sendMessage a échoué (HTTP ${response.status}).`);
}

export async function sendTo(
  ctx: ChannelContext,
  recipientId: string,
  text: string,
): Promise<void> {
  if (activeChannel() === 'telegram') await sendThroughTelegram(ctx, recipientId, text);
  else await sendThroughWhatsApp(ctx, recipientId, text);
}
