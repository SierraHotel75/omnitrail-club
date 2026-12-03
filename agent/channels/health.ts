import { defineChannel, GET } from 'eve/channels';
import { checkTransitIndex, type CanaryStep } from '../../lib/club/canary';
import { getDeps } from '../../lib/club/deps';

// Cheap public probe: only the transit index load, no ORS/Overpass call.
export async function healthReport(): Promise<CanaryStep> {
  return checkTransitIndex(getDeps());
}

export default defineChannel({
  routes: [
    GET('/eve/v1/canary/health', async () => {
      const step = await healthReport();
      return new Response(JSON.stringify(step), {
        status: step.ok ? 200 : 503,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        },
      });
    }),
  ],
});
