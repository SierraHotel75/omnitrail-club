import { createHash } from 'node:crypto';
import { defineTool } from 'eve/tools';
import { always } from 'eve/tools/approval';
import { z } from 'zod';
import {
  markSent,
  requirePlan,
  sendToSubscribers,
  wasSent,
} from '../../lib/club/publish';
import { getSubscribers } from '../../lib/club/subscribers';

export default defineTool({
  description:
    "Envoie une alerte WhatsApp aux membres du club à propos d'une sortie (train supprimé, météo, changement de lieu). Demande l'accord de l'organisateur avant l'envoi.",
  inputSchema: z.object({
    planId: z.string().min(1).describe('Identifiant de la sortie concernée (renvoyé par plan_outing).'),
    text: z
      .string()
      .min(1)
      .max(4096)
      .describe('Texte de l’alerte à envoyer tel quel aux membres, en français.'),
  }),
  approval: {
    request: always(),
    // The organizer approves the text itself, not only the recipient count.
    prompt: ({ input }) =>
      `Envoyer cette alerte à ${getSubscribers().length} membres ?\n\n« ${input.text} »`,
  },
  async execute({ planId, text }, ctx) {
    await requirePlan(planId);
    // Keyed on a hash of the text: J-1 and J0 checks send different alerts for
    // the same outing, while the text stays a safe single path segment.
    const alertKey = `${planId}:${createHash('sha256').update(text).digest('hex').slice(0, 16)}`;
    if (await wasSent(alertKey, 'send_alert')) {
      return { status: 'already_sent' as const, planId, sent: [], failed: [] };
    }

    const { sent, failed } = await sendToSubscribers(ctx, text);
    await markSent(alertKey, 'send_alert');
    return { status: 'sent' as const, planId, sent, failed };
  },
  toModelOutput(output) {
    const detail =
      output.status === 'sent'
        ? `Alerte envoyée à ${output.sent.length} membre(s) pour la sortie ${output.planId}, ` +
          `${output.failed.length} échec${output.failed.length > 1 ? 's' : ''}.`
        : `Alerte déjà envoyée pour la sortie ${output.planId}, rien renvoyé.`;
    return { type: 'text', value: detail };
  },
});
