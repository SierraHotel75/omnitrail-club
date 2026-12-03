import { defineTool } from 'eve/tools';
import { z } from 'zod';
import { getDeps } from '../../lib/club/deps';

export default defineTool({
  description:
    "Vérifie qu'un train relie la gare de départ du club à la gare de la sortie, en arrivant avant l'heure demandée. Renvoie le statut (ok, disrupted, no_journey), les heures et les perturbations.",
  inputSchema: z.object({
    stationId: z.string().min(1).describe('Identifiant IDFM (stop area) de la gare de la sortie.'),
    arriveBy: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      .describe("Heure d'arrivée souhaitée, format YYYY-MM-DDTHH:mm (Europe/Paris)."),
  }),
  async execute({ stationId, arriveBy }) {
    return getDeps().transit.checkJourney({ stationId, arriveBy });
  },
});
