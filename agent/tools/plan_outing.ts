import { defineTool } from 'eve/tools';
import { z } from 'zod';
import { getDeps } from '../../lib/club/deps';
import { formatOutingPlan } from '../../lib/club/format';
import { planOuting } from '../../lib/club/planner';
import { savePlan } from '../../lib/club/store';

const distanceKm = z
  .number()
  .min(3)
  .max(60)
  .describe('Distance de la boucle pour ce groupe, entre 3 et 60 km.');

export default defineTool({
  description:
    "Génère une sortie de club : une boucle de course à pied par groupe au départ d'une gare, avec points d'eau, météo et ravitaillement. Utilise les identifiants exacts renvoyés par find_station.",
  inputSchema: z.object({
    stationId: z.string().min(1).describe('Identifiant IDFM (stop area) de la gare (champ id de find_station).'),
    stationName: z.string().min(1).describe('Nom de la gare (champ name de find_station).'),
    lat: z.number().describe('Latitude de la gare.'),
    lon: z.number().describe('Longitude de la gare.'),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      .describe('Date et heure de départ locales, format YYYY-MM-DDTHH:mm (Europe/Paris).'),
    distancesKm: z
      .object({
        easy: distanceKm.optional(),
        intermediate: distanceKm.optional(),
        fast: distanceKm.optional(),
      })
      .refine((value) => Object.values(value).some((km) => km !== undefined), {
        message: 'Indique au moins une distance de groupe.',
      }),
  }),
  async execute(input) {
    const plan = await planOuting(
      {
        station: {
          id: input.stationId,
          name: input.stationName,
          lat: input.lat,
          lon: input.lon,
        },
        date: input.date,
        distancesKm: input.distancesKm,
      },
      getDeps().planner,
    );
    savePlan(plan);
    return { plan, message: formatOutingPlan(plan) };
  },
  toModelOutput(output) {
    const groups = output.plan.groups
      .map(
        (group) =>
          `${group.group}: ${group.actualKm.toFixed(1)} km (cible ${group.targetKm} km), ` +
          `D+ ${Math.round(group.elevationGainM)} m, ${group.waterPoints.length} point(s) d'eau, seed ${group.seed}`,
      )
      .join('\n');
    return {
      type: 'text',
      value: `planId: ${output.plan.id}\n${groups}\n\n${output.message}`,
    };
  },
});
