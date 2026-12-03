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

export async function sendTo(
  ctx: ChannelContext,
  recipientId: string,
  text: string,
): Promise<void> {
  if (activeChannel() === 'telegram') await sendThroughTelegram(ctx, recipientId, text);
  else await sendThroughWhatsApp(ctx, recipientId, text);
}
