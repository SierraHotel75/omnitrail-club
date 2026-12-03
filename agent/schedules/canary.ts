import { defineSchedule } from 'eve/schedules';
import { formatCanaryAlert, runCanary } from '../../lib/club/canary';
import { sendTo } from '../../lib/club/channel';
import { organizerId } from '../../lib/club/subscribers';

// Daily canary on the real dependencies (transit index, PRIM, ORS, Overpass,
// Open-Meteo). The run is logged every day; the organizer is only pinged when
// a step breaks, so a green run stays silent.
export default defineSchedule({
  cron: '0 6 * * *',
  timezone: 'Europe/Paris',
  async run({ to }) {
    const report = await runCanary();
    console.log(JSON.stringify(report));

    if (report.ok) return;
    const recipient = organizerId();
    if (!recipient) return;

    // sendTo lazy-imports the channel: missing credentials never break module load.
    await sendTo({ to }, recipient, formatCanaryAlert(report));
  },
});
