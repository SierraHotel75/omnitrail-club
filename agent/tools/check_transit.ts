import { defineTool } from 'eve/tools';
import { z } from 'zod';
import { getDeps } from '../../lib/club/deps';
import { formatTransitCheck } from '../../lib/club/format';

const localDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  .describe('Heure locale Europe/Paris, format YYYY-MM-DDTHH:mm.');

export default defineTool({
  description:
    "Vérifie qu'un train relie la gare de départ du club à la gare de la sortie, en arrivant avant l'heure demandée. Renvoie le statut (ok, disrupted, no_journey), les heures, les arrêts où monter et les perturbations. Avec `returnAfter`, renvoie aussi les prochains trains de retour directs vers une gare d'origine. Recopie le champ `message` tel quel.",
  inputSchema: z.object({
    stationId: z.string().min(1).describe('Identifiant IDFM (stop area) de la gare de la sortie.'),
    arriveBy: localDateTime.describe("Heure d'arrivée souhaitée à la gare de la sortie."),
    returnAfter: localDateTime
      .optional()
      .describe(
        'Heure de départ minimale pour le retour (fin du groupe le plus lent + 15 min).',
      ),
  }),
  async execute({ stationId, arriveBy, returnAfter }) {
    const transit = getDeps().transit;
    const check = await transit.checkJourney({ stationId, arriveBy });
    if (!returnAfter || !transit.returnTrains) {
      return { ...check, message: formatTransitCheck(check) };
    }

    // shortcut: no platform in static GTFS, use PRIM real-time if the club wants it
    const returns = await transit.returnTrains({ fromId: stationId, after: returnAfter });
    return { ...check, returns, message: formatTransitCheck(check, returns) };
  },
});
