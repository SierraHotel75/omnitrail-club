import type { ToolContext } from 'eve/tools';
import { activeChannel, sendTelegramText, sendTo } from './channel';
import type { OutingPlan } from './planner';
import {
  clearSentMarkersForTests,
  getPlan,
  markSent as storeMarkSent,
  wasSent as storeWasSent,
} from './store';
import { getSubscribers } from './subscribers';
import { ClubError } from './types';

export type PublishTool = 'publish_outing' | 'send_alert';

// Sent markers live in the store so a retry after a cold start still knows the
// outing went out.
export async function wasSent(planId: string, tool: PublishTool): Promise<boolean> {
  return storeWasSent(planId, tool);
}

export async function markSent(planId: string, tool: PublishTool): Promise<void> {
  await storeMarkSent(planId, tool);
}

export async function requirePlan(planId: string): Promise<OutingPlan> {
  const plan = await getPlan(planId);
  if (!plan) {
    throw new ClubError('PLAN_NOT_FOUND', `Aucune sortie trouvée pour l'identifiant ${planId}.`);
  }
  return plan;
}

const dayFormatter = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const timeFormatter = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
});

// "2026-12-13T09:00" -> "dimanche 13 décembre à 9 h 00" (Europe/Paris wall clock).
export function formatPlanDate(date: string): string {
  const [dayPart, timePart = '00:00'] = date.split('T');
  const [year, month, day] = dayPart.split('-').map(Number);
  const [hours, minutes] = timePart.split(':').map(Number);
  const instant = new Date(Date.UTC(year, month - 1, day, hours, minutes));
  return `${dayFormatter.format(instant)} à ${timeFormatter.format(instant).replace(':', ' h ')}`;
}

export type TextSender = (recipient: string, text: string) => Promise<void> | void;

let testSender: TextSender | null = null;

export function setSenderForTests(sender: TextSender | null): void {
  testSender = sender;
}

// Telegram texts go straight to the Bot API so members get them word for word.
// shortcut: WhatsApp still uses context.to, which hands the text to the model in
// a session; switch it to a direct send if the club moves to WhatsApp.
// Tests swap the sender through setSenderForTests so everyone stays offline.
export async function sendText(ctx: ToolContext, recipient: string, text: string): Promise<void> {
  if (testSender) await testSender(recipient, text);
  else if (activeChannel() === 'telegram') await sendTelegramText(recipient, text);
  else await sendTo(ctx, recipient, text);
}

export type SubscriberSendResult = { sent: string[]; failed: string[] };

export async function sendToSubscribers(
  ctx: ToolContext,
  text: string,
): Promise<SubscriberSendResult> {
  const sent: string[] = [];
  const failed: string[] = [];
  for (const recipient of getSubscribers()) {
    try {
      await sendText(ctx, recipient, text);
      sent.push(recipient);
    } catch {
      // One member blocking the bot must not stop the rest of the broadcast.
      console.warn(`[club] send failed for recipient ${recipient}`);
      failed.push(recipient);
    }
  }
  return { sent, failed };
}

export function resetPublishStateForTests(): void {
  clearSentMarkersForTests();
  testSender = null;
}
