import { defineEval } from 'eve/evals';
import { includes, satisfies } from 'eve/evals/expect';
import { CHANTILLY, OUTING_DATE, clubStubs } from './club-fixtures.js';

// A complete request resolves the station, then plans the outing with the exact
// id and start time, and relays the plan message.
export default defineEval({
  description: 'Avec une date, l’agent résout la gare puis planifie la sortie.',
  async test(t) {
    const session = await t.session({ stubs: clubStubs });
    const turn = await session.send(
      'Sortie à Chantilly le dimanche 13 décembre 2026 à 9 h, boucle principale de 22 km.',
    );
    turn.expectOk();

    turn.toolOrder(['find_station', 'plan_outing']);
    turn.calledTool('find_station', { input: { query: /chantilly/i } });
    turn.calledTool('plan_outing', {
      input: { stationId: CHANTILLY.id, date: OUTING_DATE },
    });
    t.check(turn.reply, includes(CHANTILLY.name));
    // The plan message is relayed whole (water points kept) and without a
    // technical station id. Markdown bold is stripped by the Telegram channel
    // (`onTelegramReply`), so the cheap model's `**` is not gated here.
    t.check(turn.reply, includes('Étang de la Loge'));
    t.check(
      turn.reply,
      satisfies((reply: string) => !/IDFM:|stop_area:/.test(reply), 'no station ids'),
    );
    t.succeeded();
  },
});
