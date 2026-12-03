import type { ToolContext } from 'eve/tools';
import { sendTo } from './channel';
import type { OutingPlan } from './planner';
import { getPlan } from './store';
import { getSubscribers } from './subscribers';
import { ClubError } from './types';

export type PublishTool = 'publish_outing' | 'send_alert';

// shortcut: in-memory, lost on cold start; move to the plan store in the refining loop (case 04)
const sent = new Set<string>();

function key(planId: string, tool: PublishTool): string {
  return `${tool}:${planId}`;
}

export function wasSent(planId: string, tool: PublishTool): boolean {
  return sent.has(key(planId, tool));
}

export function markSent(planId: string, tool: PublishTool): void {
  sent.add(key(planId, tool));
}

export function requirePlan(planId: string): OutingPlan {
  const plan = getPlan(planId);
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

// context.to starts a session on the destination channel, which is how eve posts
// proactively. channel.ts builds the Telegram chatId target or the WhatsApp
// whatsapp:{phoneNumberId}:{userWaId} thread id. Tests swap the sender through
// setSenderForTests so both subscribers and pacers stay offline.
export async function sendText(ctx: ToolContext, recipient: string, text: string): Promise<void> {
  if (testSender) await testSender(recipient, text);
  else await sendTo(ctx, recipient, text);
}

export async function sendToSubscribers(ctx: ToolContext, text: string): Promise<string[]> {
  const recipients = getSubscribers();
  for (const recipient of recipients) {
    await sendText(ctx, recipient, text);
  }
  return recipients;
}

export function resetPublishStateForTests(): void {
  sent.clear();
  testSender = null;
}
