// Live check: npx tsx --env-file=.env scripts/try-transit.ts "<station>" <YYYY-MM-DDTHH:mm>
import { getDeps } from '../lib/club/deps';
const [q = 'Fontainebleau', at = '2026-12-06T09:00'] = process.argv.slice(2);
const t = getDeps().transit;
const [s] = await t.findStations(q);
console.log(s, await t.checkJourney({ stationId: s.id, arriveBy: at }));
