import { defineTool } from 'eve/tools';
import { z } from 'zod';
import { getDeps } from '../../lib/club/deps';

export default defineTool({
  description:
    "Cherche les gares d'Île-de-France (RER, Transilien, métro, tram) correspondant à un nom de gare ou de ville. Appelle toujours cet outil avant de proposer une sortie, et demande à l'organisateur de choisir quand plusieurs gares correspondent.",
  inputSchema: z.object({
    query: z.string().min(1).describe('Nom de la gare ou de la ville, par exemple « Chantilly ».'),
  }),
  async execute({ query }) {
    const candidates = await getDeps().transit.findStations(query);
    return { candidates };
  },
});
