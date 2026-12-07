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
import { getCachedPlan, markLatestOuting } from '../../lib/club/store';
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
      // A crash between markSent and markLatestOuting would otherwise leave the marker stale.
      await markLatestOuting(plan);
      return {
        status: 'already_sent' as const,
        planId,
        sent: [],
        failed: [],
        checks: 'scheduled' as const,
      };
    }

    const { sent, failed } = await sendToSubscribers(
      ctx,
      formatOutingPlan(plan, outingUrl(plan.id)),
    );
    await markSent(planId, 'publish_outing');
    await markLatestOuting(plan);
    let checks: 'scheduled' | 'failed' = 'scheduled';
    try {
      await afterPublish(plan);
    } catch {
      // The outing already reached members: a scheduling failure must not make
      // a retry skip the checks as already_sent.
      console.warn(`[club] check scheduling failed for plan ${planId}`);
      checks = 'failed';
    }
    return { status: 'sent' as const, planId, sent, failed, checks };
  },
  toModelOutput(output) {
    if (output.status === 'already_sent') {
      return {
        type: 'text',
        value: `Sortie ${output.planId} déjà publiée, rien renvoyé.`,
      };
    }
    const detail =
      `Sortie ${output.planId} publiée à ${output.sent.length} membre(s), ` +
      `${output.failed.length} échec${output.failed.length > 1 ? 's' : ''}.` +
      (output.checks === 'failed'
        ? " Les vérifications automatiques n'ont pas pu être programmées."
        : '');
    return { type: 'text', value: detail };
  },
});
