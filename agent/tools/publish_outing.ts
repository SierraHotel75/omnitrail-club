import { defineTool } from 'eve/tools';
import { always } from 'eve/tools/approval';
import { z } from 'zod';
import { formatOutingPlan } from '../../lib/club/format';
import type { OutingPlan } from '../../lib/club/planner';
import {
  formatPlanDate,
  markSent,
  requirePlan,
  sendToSubscribers,
  wasSent,
} from '../../lib/club/publish';
import { getPlan } from '../../lib/club/store';
import { getSubscribers } from '../../lib/club/subscribers';

// Task 10 replaces this no-op with the dynamic checks schedules.
export let afterPublish: (plan: OutingPlan) => Promise<void> = async () => {};

export default defineTool({
  description:
    "Publie une sortie déjà générée à tous les membres du club sur WhatsApp. Demande l'accord de l'organisateur avant l'envoi.",
  inputSchema: z.object({
    planId: z.string().min(1).describe('Identifiant de la sortie renvoyé par plan_outing.'),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) => {
      const plan = getPlan(input.planId);
      const members = getSubscribers().length;
      if (!plan) return `Publier cette sortie à ${members} membres ?`;
      return `Publier la sortie ${plan.station.name} du ${formatPlanDate(plan.date)} à ${members} membres ?`;
    },
  },
  async execute({ planId }, ctx) {
    const plan = requirePlan(planId);
    if (wasSent(planId, 'publish_outing')) {
      return { status: 'already_sent' as const, planId, recipients: [] };
    }

    const recipients = await sendToSubscribers(ctx, formatOutingPlan(plan));
    markSent(planId, 'publish_outing');
    await afterPublish(plan);
    return { status: 'sent' as const, planId, recipients };
  },
  toModelOutput(output) {
    const detail =
      output.status === 'sent'
        ? `Sortie ${output.planId} publiée à ${output.recipients.length} membre(s).`
        : `Sortie ${output.planId} déjà publiée, rien renvoyé.`;
    return { type: 'text', value: detail };
  },
});
