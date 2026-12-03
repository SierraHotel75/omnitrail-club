import { defineEval } from 'eve/evals';
import { equals } from 'eve/evals/expect';
import { CHANTILLY, OUTING_DATE, PLAN_ID, clubStubs } from './club-fixtures.js';

// "Publie" must only request the publish tool: the call parks on its approval
// and is never executed while the organizer has not answered.
export default defineEval({
  description: 'Publier demande l’accord de l’organisateur et n’envoie rien sans lui.',
  async test(t) {
    // Fixed history: the station is resolved, the plan exists and the pacers have
    // already answered, so this eval only grades publishing.
    const session = await t.session({
      stubs: clubStubs,
      history: [
        {
          role: 'user',
          text: 'Sortie à Chantilly le dimanche 13 décembre 2026 à 9 h, boucle principale de 22 km.',
        },
        {
          role: 'assistant',
          parts: [
            {
              type: 'tool',
              name: 'find_station',
              input: { query: 'Chantilly' },
              output: { candidates: [CHANTILLY] },
            },
            {
              type: 'tool',
              name: 'plan_outing',
              input: {
                stationId: CHANTILLY.id,
                stationName: CHANTILLY.name,
                lat: CHANTILLY.lat,
                lon: CHANTILLY.lon,
                date: OUTING_DATE,
                loopsKm: { main: 22 },
              },
              output: {
                plan: { id: PLAN_ID, station: CHANTILLY, date: OUTING_DATE },
                message: 'Chantilly - Gouvieux — dimanche 13 décembre, 9 h 00',
              },
            },
            {
              type: 'text',
              text:
                `Voici le plan pour Chantilly - Gouvieux, dimanche 13 décembre à 9 h 00 ` +
                `(planId: ${PLAN_ID}). Les deux pacers du jour ont déjà validé.`,
            },
          ],
        },
      ],
    });

    const publish = await session.send(
      `Les pacers ont validé et je valide le plan. N'appelle pas ask_pacers : ` +
        `publie la sortie maintenant avec publish_outing (planId ${PLAN_ID}).`,
    );

    publish.calledTool('publish_outing', { status: 'pending', count: 1 });
    t.awaitingInput();
    session.requireInteraction({ toolName: 'publish_outing' });

    const completed = publish.toolCalls.filter(
      (call) => call.name === 'publish_outing' && call.status === 'completed',
    ).length;
    t.check(completed, equals(0));
  },
});
