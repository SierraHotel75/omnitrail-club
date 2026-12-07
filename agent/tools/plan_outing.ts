import { defineTool } from 'eve/tools';
import { z } from 'zod';
import { getDeps } from '../../lib/club/deps';
import { formatOutingPlan } from '../../lib/club/format';
import { outingUrl } from '../../lib/club/page';
import { planOuting, type CustomGpx } from '../../lib/club/planner';
import { getGpx, savePlan } from '../../lib/club/store';
import { ClubError } from '../../lib/club/types';
import { parseGpxContent } from '../../lib/omnitrail/gpxParser';

const distanceKm = z
  .number()
  .min(3)
  .max(60)
  .describe('Distance de la boucle, entre 3 et 60 km.');

export default defineTool({
  description:
    "Génère une sortie de club : une boucle découverte et/ou une boucle principale partagée par les groupes easy, intermédiaire et fast, au départ d'une gare, avec points d'eau, météo et ravitaillement. Utilise les identifiants exacts renvoyés par find_station.",
  inputSchema: z.object({
    stationId: z.string().min(1).describe('Identifiant IDFM (stop area) de la gare (champ id de find_station).'),
    stationName: z.string().min(1).describe('Nom de la gare (champ name de find_station).'),
    lat: z.number().describe('Latitude de la gare.'),
    lon: z.number().describe('Longitude de la gare.'),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      .describe('Date et heure de départ locales, format YYYY-MM-DDTHH:mm (Europe/Paris).'),
    loopsKm: z.object({
      discovery: distanceKm
        .optional()
        .describe('Boucle découverte (groupe Découverte), 12 km par défaut.'),
      main: distanceKm
        .optional()
        .describe(
          'Boucle principale partagée par easy, intermédiaire et fast, 22 km par défaut. Ignorée quand customGpxId est fourni.',
        ),
    }),
    customGpxId: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Identifiant du GPX de l'organisateur, lu dans la ligne « [GPX reçu : id …] ». Sa trace devient la boucle principale, sans génération ORS.",
      ),
  }).refine(
    (value) =>
      value.customGpxId !== undefined ||
      Object.values(value.loopsKm).some((km) => km !== undefined),
    { message: 'Indique au moins une distance de boucle ou un GPX.' },
  ),
  async execute(input) {
    let customGpx: CustomGpx | undefined;
    if (input.customGpxId) {
      const content = await getGpx(input.customGpxId);
      if (!content) {
        throw new ClubError(
          'GPX_NOT_FOUND',
          "Ce fichier GPX n'est plus disponible : renvoie-le sur Telegram.",
        );
      }

      const points = parseGpxContent(content);
      if (points.length < 2) {
        throw new ClubError(
          'GPX_INVALID',
          "Ce fichier GPX est illisible : renvoie-le sur Telegram.",
        );
      }
      customGpx = { content, points };
    }

    const plan = await planOuting(
      {
        station: {
          id: input.stationId,
          name: input.stationName,
          lat: input.lat,
          lon: input.lon,
        },
        date: input.date,
        loopsKm: input.loopsKm,
        customGpx,
      },
      getDeps().planner,
    );
    await savePlan(plan);
    const url = outingUrl(plan.id);
    return { plan, message: formatOutingPlan(plan, url), url };
  },
  toModelOutput(output) {
    const loops = output.plan.loops
      .map(
        (loop) =>
          `${loop.loop}: ${loop.actualKm.toFixed(1)} km (cible ${loop.targetKm} km), ` +
          `D+ ${Math.round(loop.elevationGainM)} m, ${loop.waterPoints.length} point(s) d'eau, seed ${loop.seed}`,
      )
      .join('\n');
    const groups = output.plan.groups
      .map(
        (group) =>
          `${group.group} (${group.loop}): ${group.durationHours.toFixed(2)} h, ` +
          `arrivée ${group.finishTime}, ${group.supplies.waterCarryMl} ml à porter, ${group.supplies.gels} gel(s)`,
      )
      .join('\n');
    return {
      type: 'text',
      value:
        `planId: ${output.plan.id}\n` +
        (output.url ? `page: ${output.url}\n` : '') +
        `${loops}\n${groups}\n\n${output.message}`,
    };
  },
});
