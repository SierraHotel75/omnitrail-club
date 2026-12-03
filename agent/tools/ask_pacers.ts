import { defineTool } from 'eve/tools';
import { always } from 'eve/tools/approval';
import { z } from 'zod';
import { getDeps } from '../../lib/club/deps';
import { formatDay } from '../../lib/club/format';
import {
  availablePacers,
  formatPacerInvite,
  maybePacers,
  parsePacerSheet,
  pacerRecipient,
} from '../../lib/club/pacers';
import type { OutingPlan } from '../../lib/club/planner';
import { requirePlan, sendText } from '../../lib/club/publish';
import {
  getCachedPlan,
  getPacerRequests,
  savePacerRequests,
  type PacerRequests,
} from '../../lib/club/store';

function countToAsk(plan: OutingPlan): number | null {
  try {
    const slots = parsePacerSheet(getDeps().pacers.fetchPacerSheet());
    return availablePacers(slots, plan.date).filter((pacer) =>
      pacerRecipient(slots, pacer.pacer, plan.date),
    ).length;
  } catch {
    return null;
  }
}

export default defineTool({
  description:
    "Demande aux pacers disponibles du jour de valider une sortie déjà générée. Envoie un message à chacun et enregistre ses réponses OUI/NON. Demande l'accord de l'organisateur avant l'envoi.",
  inputSchema: z.object({
    planId: z.string().min(1).describe('Identifiant de la sortie renvoyé par plan_outing.'),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) => {
      // eve's approval prompt is synchronous: use the read-through cache that
      // plan_outing/savePlan filled earlier in the conversation.
      const plan = getCachedPlan(input.planId);
      if (!plan) return 'Demander aux pacers disponibles de valider cette sortie ?';
      const count = countToAsk(plan);
      if (count === null) {
        return `Demander aux pacers disponibles de valider la sortie ${plan.station.name} du ${formatDay(plan.date)} ?`;
      }
      return (
        `Demander à ${count} pacer${count > 1 ? 's' : ''} de valider ` +
        `la sortie ${plan.station.name} du ${formatDay(plan.date)} ?`
      );
    },
  },
  async execute({ planId }, ctx) {
    const plan = await requirePlan(planId);
    if (await getPacerRequests(planId)) {
      return {
        status: 'already_asked' as const,
        planId,
        recipients: [] as string[],
        maybe: [] as string[],
        missing: [] as string[],
        report: '',
      };
    }

    const slots = parsePacerSheet(getDeps().pacers.fetchPacerSheet());
    const available = availablePacers(slots, plan.date);
    const maybe = maybePacers(slots, plan.date);
    const requests: PacerRequests = {
      date: plan.date.slice(0, 10),
      station: plan.station.name,
      requests: {},
    };

    const sends: { recipient: string; text: string }[] = [];
    const recipients: string[] = [];
    const missing: string[] = [];
    const seen = new Set<string>();

    for (const { pacer, group } of available) {
      const recipient = pacerRecipient(slots, pacer, plan.date);
      if (!recipient) {
        missing.push(pacer);
        continue;
      }
      if (seen.has(recipient)) continue;
      seen.add(recipient);

      requests.requests[recipient] = { pacer, group, answer: 'pending' };
      recipients.push(recipient);
      sends.push({ recipient, text: formatPacerInvite(plan, pacer, group) });
    }

    // Save before sending: a retry after a partial failure must not double-send.
    await savePacerRequests(planId, requests);

    for (const { recipient, text } of sends) {
      await sendText(ctx, recipient, text);
    }

    const reportLines =
      recipients.length === 0 ? ['Aucun pacer joint.'] : [`Pacers sollicités : ${recipients.length}.`];
    for (const pacer of maybe) reportLines.push(`${pacer} : peut-être, à relancer`);
    for (const pacer of missing) {
      reportLines.push(`${pacer} : pas de Telegram, à contacter à la main`);
    }
    const report = reportLines.join('\n');

    return { status: 'asked' as const, planId, recipients, maybe, missing, report };
  },
  toModelOutput(output) {
    if (output.status === 'already_asked') {
      return {
        type: 'text',
        value: `Les pacers ont déjà été sollicités pour la sortie ${output.planId}, rien renvoyé.`,
      };
    }
    return { type: 'text', value: output.report };
  },
});
