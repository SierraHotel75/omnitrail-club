import { defineTool } from 'eve/tools';
import { z } from 'zod';
import { getDeps } from '../../lib/club/deps';
import { checkWeather } from '../../lib/club/weather';

export default defineTool({
  description:
    "Vérifie les prévisions météo (températures, pluie, vent) sur la durée d'une sortie, à partir des coordonnées de la gare et de l'heure de départ. Renvoie un résumé et des alertes en français.",
  inputSchema: z.object({
    lat: z.number().describe('Latitude de la gare (ou du point de départ).'),
    lon: z.number().describe('Longitude de la gare (ou du point de départ).'),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      .describe('Heure de départ de la sortie, format YYYY-MM-DDTHH:mm (Europe/Paris).'),
    durationHours: z
      .number()
      .positive()
      .max(24)
      .optional()
      .describe("Durée de la sortie en heures (2 par défaut)."),
  }),
  async execute(input) {
    return checkWeather(input, getDeps().weather);
  },
  toModelOutput(output) {
    if (output.status === 'unavailable') {
      return { type: 'text', value: output.note };
    }

    const summary = output.summary;
    const lines = [
      `Température : ${summary.minTempC} à ${summary.maxTempC} °C`,
      `Précipitations : ${summary.precipitationMm} mm` +
        (summary.maxPrecipitationProbabilityPct === null
          ? ''
          : ` (probabilité max ${summary.maxPrecipitationProbabilityPct} %)`),
    ];
    if (summary.maxWindKmh !== null) {
      lines.push(`Vent max : ${summary.maxWindKmh} km/h`);
    }
    lines.push(
      summary.verdicts.length > 0
        ? `Alertes : ${summary.verdicts.join(', ')}`
        : 'Pas d’alerte météo.',
    );
    return { type: 'text', value: lines.join('\n') };
  },
});
