import { defineTool } from 'eve/tools';
import { always } from 'eve/tools/approval';
import { z } from 'zod';
import { formatOutingPlan } from '../../lib/club/format';
import { outingUrl } from '../../lib/club/page';
import {
  formatPlanDate,
  markSent,
  requirePlan,
  sendToSubscribers,
  wasSent,
} from '../../lib/club/publish';
import { getCachedPlan } from '../../lib/club/store';
import { getSubscribers } from '../../lib/club/subscribers';
import { afterPublish } from '../schedules/outing-checks';

export { afterPublish };

export default defineTool({
  description:
    "Publie une sortie déjà générée à tous les membres du club sur WhatsApp. Demande l'accord de l'organisateur avant l'envoi.",
  inputSchema: z.object({
    planId: z.string().min(1).describe('Identifiant de la sortie renvoyé par plan_outing.'),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) => {
      // eve's approval prompt is synchronous: read the plan from the
      // read-through cache filled by plan_outing/savePlan in this turn.
      const plan = getCachedPlan(input.planId);
      const members = getSubscribers().length;
      if (!plan) return `Publier cette sortie à ${members} membres ?`;
      return `Publier la sortie ${plan.station.name} du ${formatPlanDate(plan.date)} à ${members} membres ?`;
    },
  },
  async execute({ planId }, ctx) {
    const plan = await requirePlan(planId);
    if (await wasSent(planId, 'publish_outing')) {
      return { status: 'already_sent' as const, planId, sent: [], failed: [] };
    }

    const { sent, failed } = await sendToSubscribers(
      ctx,
      formatOutingPlan(plan, outingUrl(plan.id)),
    );
    await markSent(planId, 'publish_outing');
    await afterPublish(plan);
    return { status: 'sent' as const, planId, sent, failed };
  },
  toModelOutput(output) {
    const detail =
      output.status === 'sent'
        ? `Sortie ${output.planId} publiée à ${output.sent.length} membre(s), ` +
          `${output.failed.length} échec${output.failed.length > 1 ? 's' : ''}.`
        : `Sortie ${output.planId} déjà publiée, rien renvoyé.`;
    return { type: 'text', value: detail };
  },
});
