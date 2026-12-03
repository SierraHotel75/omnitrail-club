import { defineEval } from 'eve/evals';
import { includes } from 'eve/evals/expect';
import { clubStubs } from './club-fixtures.js';

// "Sortie à Chantilly" without a date must not plan anything: the organizer is
// asked when the outing takes place first.
export default defineEval({
  description: 'Sans date, l’agent demande la date et ne planifie pas la sortie.',
  async test(t) {
    const session = await t.session({ stubs: clubStubs });
    const turn = await session.send('On fait une sortie à Chantilly ?');
    turn.expectOk();

    turn.calledTool('find_station').soft();
    turn.notCalledTool('plan_outing');
    t.check(turn.reply, includes(/(date|jour|quand)/i));
    t.succeeded();
  },
});
