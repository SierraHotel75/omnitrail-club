import { defineSchedule } from 'eve/schedules';
import { formatCanaryAlert, runCanary, sendTelegramAlert } from '../../lib/club/canary';
import { activeChannel, sendTo } from '../../lib/club/channel';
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

    const alert = formatCanaryAlert(report);
    if (activeChannel() === 'telegram') await sendTelegramAlert(recipient, alert);
    // shortcut: WhatsApp still goes through an agent session, switch to a direct send if it is used.
    else await sendTo({ to }, recipient, alert);
  },
});
