import { defineEval } from 'eve/evals';
import { includes, satisfies } from 'eve/evals/expect';
import { CHANTILLY, OUTING_DATE, PLAN_ID, clubStubs } from './club-fixtures.js';

// Deny on ask_pacers is the organizer's choice: the agent says nothing was sent
// and must not guess a reason (a bad plan, unavailable pacers).
export default defineEval({
  description: 'Après un refus, l’agent dit que rien n’est parti et n’invente pas de raison.',
  async test(t) {
    const session = await t.session({
      stubs: clubStubs,
      history: [
        { role: 'user', text: 'Sortie à Chantilly le dimanche 13 décembre 2026 à 9 h.' },
        {
          role: 'assistant',
          parts: [
            {
              type: 'tool',
              name: 'plan_outing',
              input: {
                stationId: CHANTILLY.id,
                stationName: CHANTILLY.name,
                lat: CHANTILLY.lat,
                lon: CHANTILLY.lon,
                date: OUTING_DATE,
              },
              output: {
                plan: { id: PLAN_ID, station: CHANTILLY, date: OUTING_DATE },
                message: 'Chantilly - Gouvieux — dimanche 13 décembre, 9 h 00',
              },
            },
            { type: 'text', text: 'Voici le plan. On demande aux pacers de le valider ?' },
          ],
        },
      ],
    });

    const ask = await session.send(`Oui, demande aux pacers (planId ${PLAN_ID}).`);
    ask.calledTool('ask_pacers', { status: 'pending', count: 1 });
    session.requireInteraction({ toolName: 'ask_pacers' });

    const denied = await session.respondAll('deny');
    t.check(denied.reply, includes(/rien envoyé/i));
    t.check(
      denied.reply,
      satisfies((reply) => !/problème|disponib|peut-être/i.test(String(reply)), 'no invented cause'),
    );
  },
});
