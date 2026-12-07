import { defineChannel, GET } from 'eve/channels';
import { getDeps } from '../../lib/club/deps';
import {
  renderNotFoundPage,
  renderOutingPage,
  returnAfter,
  type OutingPageTrains,
} from '../../lib/club/page';
import type { OutingPlan } from '../../lib/club/planner';
import { getLatestOuting, getPlan } from '../../lib/club/store';
import type { JourneyCheck, ReturnTrain } from '../../lib/club/transit';

const HTML_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'public, max-age=60',
};

const GPX_HEADERS = {
  'content-type': 'application/gpx+xml; charset=utf-8',
  'cache-control': 'public, max-age=300',
};

function htmlPage(body: string, status: number): Response {
  return new Response(body, { status, headers: HTML_HEADERS });
}

// Trains are a bonus: a missing index, a date outside the GTFS window or a PRIM
// outage must never hide the loops, so each lookup degrades to a note.
async function loadTrains(plan: OutingPlan): Promise<OutingPageTrains> {
  const transit = getDeps().transit;
  let outbound: JourneyCheck | undefined;
  let returns: ReturnTrain[] = [];
  let note: string | undefined;

  try {
    outbound = await transit.checkJourney({ stationId: plan.station.id, arriveBy: plan.date });
  } catch {
    note = 'Horaires pas encore publiés.';
  }

  if (transit.returnTrains) {
    try {
      returns = await transit.returnTrains({
        fromId: plan.station.id,
        after: returnAfter(plan),
      });
    } catch {
      note = 'Horaires pas encore publiés.';
    }
  }

  return { outbound, returns, note };
}

export default defineChannel({
  routes: [
    // Plan ids are crypto.randomUUID(): the link is public but unguessable.
    GET('/eve/v1/sortie/:id', async (_request, { params }) => {
      const plan = await getPlan(params.id);
      if (!plan) return htmlPage(renderNotFoundPage(), 404);

      const trains = await loadTrains(plan);
      const latest = await getLatestOuting(plan.station.id, plan.date.slice(0, 10));
      const replacedBy = latest && latest !== plan.id ? latest : undefined;
      return htmlPage(renderOutingPage(plan, trains, replacedBy), 200);
    }),

    GET('/eve/v1/sortie/:id/gpx/:loop', async (_request, { params }) => {
      const plan = await getPlan(params.id);
      if (!plan) return htmlPage(renderNotFoundPage(), 404);

      const loop = plan.loops.find((candidate) => candidate.loop === params.loop);
      if (!loop) {
        return htmlPage(
          renderNotFoundPage('Cette boucle ne fait pas partie de la sortie.'),
          404,
        );
      }

      return new Response(loop.gpx, {
        headers: {
          ...GPX_HEADERS,
          'content-disposition': `attachment; filename="omnitrail-${loop.loop}.gpx"`,
        },
      });
    }),
  ],
});
