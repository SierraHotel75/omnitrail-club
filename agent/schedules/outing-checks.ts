import { defineDynamicSchedules, schedules, type ScheduleClientCreate } from 'eve/schedules';
import { z } from 'zod';
import { checkTimes } from '../../lib/club/checks';
import type { OutingPlan } from '../../lib/club/planner';
import { getSubscribers } from '../../lib/club/subscribers';

const CHECK_KINDS = ['transit', 'weather', 'feedback'] as const;

const checkPayloadSchema = z
  .object({
    planId: z.string().min(1),
    check: z.enum(CHECK_KINDS),
    stationId: z.string().min(1),
    stationName: z.string().min(1),
    lat: z.number(),
    lon: z.number(),
    date: z.string().min(1),
    notify: z
      .object({
        adapterName: z.string().min(1),
        threadId: z.string().min(1),
      })
      .strict(),
  })
  .strict();

export type OutingCheckPayload = z.infer<typeof checkPayloadSchema>;

// Minimal writer surface so tests can swap in an in-memory provider.
export type CheckScheduleWriter = {
  create(input: ScheduleClientCreate<OutingCheckPayload>): Promise<unknown>;
};

// The publish tool has no access to the current thread, so the organizer
// conversation is the first WhatsApp number from CLUB_ORGANIZERS.
function organizerTarget(): OutingCheckPayload['notify'] | null {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const [organizer] = getSubscribers(process.env.CLUB_ORGANIZERS);
  if (!phoneNumberId || !organizer) return null;
  return {
    adapterName: 'whatsapp',
    threadId: `whatsapp:${phoneNumberId}:${organizer}`,
  };
}

export function checkInstruction(payload: OutingCheckPayload): string {
  const { planId, check, stationId, stationName, lat, lon, date } = payload;
  switch (check) {
    case 'transit':
      return (
        `Vérification automatique (transport) pour la sortie ${planId} à ${stationName} : ` +
        `appelle check_transit avec stationId "${stationId}" et arriveBy "${date}" ; ` +
        `si le trajet est perturbé ou absent, propose une alternative à l'organisateur et prépare une alerte send_alert.`
      );
    case 'weather':
      return (
        `Vérification automatique (météo) pour la sortie ${planId} à ${stationName} le ${date} : ` +
        `appelle check_weather avec lat ${lat}, lon ${lon}, date "${date}" ; ` +
        `si des alertes (pluie, vent, chaleur, gel) sont renvoyées, ` +
        `propose une alternative à l'organisateur et prépare une alerte send_alert.`
      );
    case 'feedback':
      return (
        `Vérification automatique (retour) pour la sortie ${planId} à ${stationName} : ` +
        `demande à l'organisateur les temps réels par groupe et son ressenti, puis propose de les enregistrer.`
      );
  }
}

const outingChecks = defineDynamicSchedules({
  id: 'outing-checks',
  inputSchema: checkPayloadSchema,
  tool: false,
  auth: () => ({ attributes: {} }),
  async run({ payload, to }) {
    // Lazy import: a missing WhatsApp credential must not break module loading.
    const { default: whatsapp } = await import('../channels/whatsapp');
    await to(whatsapp, payload.notify).send(checkInstruction(payload));
  },
});

export default outingChecks;

export async function afterPublish(
  plan: OutingPlan,
  writer?: CheckScheduleWriter,
): Promise<void> {
  const notify = organizerTarget();
  if (!notify) return;

  const client = writer ?? (await schedules(outingChecks));
  const slowestHours = plan.groups.reduce(
    (slowest, group) => Math.max(slowest, group.estimatedTimeHours),
    0,
  );
  const checks = checkTimes(plan.date, slowestHours, new Date());

  for (const { check, at } of checks) {
    await client.create({
      name: `${plan.id}-${check}-${at.replace(/:/g, '-')}`,
      expression: { type: 'single', at, timezone: 'Europe/Paris' },
      payload: {
        planId: plan.id,
        check,
        stationId: plan.station.id,
        stationName: plan.station.name,
        lat: plan.station.lat,
        lon: plan.station.lon,
        date: plan.date,
        notify,
      },
    });
  }
}
