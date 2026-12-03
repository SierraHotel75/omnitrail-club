import { defineTool } from 'eve/tools';
import { z } from 'zod';
import { groupLabel } from '../../lib/club/format';
import { getPacerRequests, type PacerAnswer } from '../../lib/club/store';

const ICON: Record<PacerAnswer, string> = {
  pending: '⏳',
  yes: '✅',
  no: '❌',
};

export default defineTool({
  description:
    "Donne à l'organisateur l'état des réponses des pacers pour une sortie : qui a validé, qui a refusé, qui n'a pas encore répondu.",
  inputSchema: z.object({
    planId: z.string().min(1).describe('Identifiant de la sortie renvoyé par plan_outing.'),
  }),
  async execute({ planId }) {
    const stored = await getPacerRequests(planId);
    if (!stored) {
      return { status: 'none' as const, planId, pacers: [], answered: 0, total: 0 };
    }

    const pacers = Object.values(stored.requests).map((request) => ({
      pacer: request.pacer,
      group: request.group,
      answer: request.answer,
    }));
    const answered = pacers.filter((pacer) => pacer.answer !== 'pending').length;
    return { status: 'ok' as const, planId, pacers, answered, total: pacers.length };
  },
  toModelOutput(output) {
    if (output.status === 'none') {
      return {
        type: 'text',
        value: `Aucune demande pacer enregistrée pour la sortie ${output.planId}.`,
      };
    }

    const lines = output.pacers.map((pacer) => {
      const label = pacer.group ? groupLabel(pacer.group) : 'groupe non précisé';
      return `${pacer.pacer} : ${ICON[pacer.answer]} (${label})`;
    });
    return {
      type: 'text',
      value:
        `Réponses des pacers pour ${output.planId} : ${output.answered}/${output.total}.\n` +
        lines.join('\n'),
    };
  },
});
