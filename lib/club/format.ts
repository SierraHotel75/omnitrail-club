import type { GroupPace, LoopPlan, OutingPlan } from './planner';
import type { JourneyCheck, ReturnTrain } from './transit';
import type { GroupId, LoopId } from './types';

const LOOP_LABEL: Record<LoopId, string> = {
  discovery: 'Découverte',
  main: 'Principale',
};

const GROUP_LABEL: Record<GroupId, string> = {
  discovery: 'Découverte',
  easy: 'Easy',
  intermediate: 'Intermédiaire',
  fast: 'Fast',
};

const MAX_WATER_POINTS_SHOWN = 5;
const MAX_MESSAGE_CHARS = 4096;

const dateFormatter = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

type LocalDateTime = { year: number; month: number; day: number; hour: number; minute: number };

function parseLocal(date: string): LocalDateTime {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(date);
  if (!match) {
    return { year: 1970, month: 1, day: 1, hour: 0, minute: 0 };
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
  };
}

export function formatDay(date: string): string {
  const { year, month, day } = parseLocal(date);
  return dateFormatter.format(new Date(Date.UTC(year, month - 1, day)));
}

export function formatTime(date: string): string {
  const { hour, minute } = parseLocal(date);
  return `${hour} h ${String(minute).padStart(2, '0')}`;
}

// "12:00" -> "12 h 00" (finish times are already Europe/Paris wall clock).
export function formatFinishTime(value: string): string {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return value;
  return `${Number(match[1])} h ${match[2]}`;
}

// 10.2 -> "10,2" (French decimal comma).
export function decimal(value: number, digits = 1): string {
  return value.toFixed(digits).replace('.', ',');
}

// 1000 -> "1 L", 1500 -> "1,5 L", 750 -> "0,75 L".
export function liters(ml: number): string {
  const value = Number((ml / 1000).toFixed(2));
  return `${String(value).replace('.', ',')} L`;
}

// 1.26 h -> "~1 h 16", 0.75 h -> "~45 min".
export function duration(hours: number): string {
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `~${m} min`;
  return m === 0 ? `~${h} h` : `~${h} h ${String(m).padStart(2, '0')}`;
}

export function groupLabel(group: GroupId): string {
  return GROUP_LABEL[group];
}

function waterPointsLine(loop: LoopPlan, waterDataUnavailable: boolean): string {
  if (loop.waterPoints.length === 0) {
    return waterDataUnavailable
      ? "🚰 Points d'eau indisponibles (OpenStreetMap ne répond pas), prévoir de l'autonomie."
      : "🚰 Aucun point d'eau trouvé";
  }

  const shown = loop.waterPoints
    .slice(0, MAX_WATER_POINTS_SHOWN)
    .map((point) => `km ${decimal(point.kmFromStart)} ${point.name}`);
  const hidden = loop.waterPoints.length - shown.length;
  const list = hidden > 0 ? `${shown.join(', ')}, … et ${hidden} autres` : shown.join(', ');
  return `🚰 Points d'eau : ${list}`;
}

function formatLoop(loop: LoopPlan, waterDataUnavailable: boolean): string {
  const offTarget =
    loop.targetKm > 0 && Math.abs(loop.actualKm - loop.targetKm) / loop.targetKm > 0.1;
  const requested = offTarget
    ? ` (${decimal(loop.targetKm, Number.isInteger(loop.targetKm) ? 0 : 1)} km demandés)`
    : '';
  const trails =
    loop.trailShare === undefined ? '' : `, ${Math.round(loop.trailShare * 100)} % sentiers`;
  return [
    `Boucle ${LOOP_LABEL[loop.loop]} — ${decimal(loop.actualKm)} km${requested}, D+ ${Math.round(loop.elevationGainM)} m${trails}`,
    waterPointsLine(loop, waterDataUnavailable),
  ].join('\n');
}

function formatGroup(group: GroupPace): string {
  const supplies = group.supplies;
  const food =
    supplies.foodKcal === 0
      ? '🍫 Nourriture : aucune (moins d’une heure)'
      : `🍫 Nourriture : ${supplies.foodKcal} kcal (${supplies.gels} gel${supplies.gels > 1 ? 's' : ''})`;

  return [
    `${GROUP_LABEL[group.group]} — ${duration(group.durationHours)}, arrivée ${formatFinishTime(group.finishTime)}`,
    `💧 Eau : ${liters(supplies.waterCarryMl)} au départ (${liters(supplies.waterTotalMl)} sur la sortie)`,
    food,
  ].join('\n');
}

function clampToWhatsApp(message: string): string {
  return message.length <= MAX_MESSAGE_CHARS
    ? message
    : `${message.slice(0, MAX_MESSAGE_CHARS - 1)}…`;
}

// Full outing plan as a WhatsApp message (French, plain text: Telegram shows `*` as-is). The
// public page link is optional: without PUBLIC_BASE_URL there is no page.
export function formatOutingPlan(plan: OutingPlan, pageUrl?: string | null): string {
  const lines = [`${plan.station.name} — ${formatDay(plan.date)}, ${formatTime(plan.date)}`];
  if (plan.weatherNote) lines.push(`⚠️ ${plan.weatherNote}`);
  if (pageUrl) lines.push(`🗺️ Page de la sortie : ${pageUrl}`);

  const blocks = [
    ...plan.loops.map((loop) => formatLoop(loop, plan.waterDataUnavailable === true)),
    ...plan.groups.map(formatGroup),
  ];
  return clampToWhatsApp([lines.join('\n'), ...blocks].join('\n\n'));
}

// Boarding times come as HH:MM:SS; the club writes them as "6 h 30".
function clockTime(value: string): string {
  return formatFinishTime(value.slice(0, 5));
}

// Transit result as a ready-made WhatsApp message, relayed as-is by the bot.
export function formatTransitCheck(check: JourneyCheck, returns?: ReturnTrain[]): string {
  const lines: string[] = [];

  if (check.status === 'no_journey') {
    lines.push("🚆 Aucun train direct n'arrive à temps pour cette sortie.");
  } else {
    const times =
      check.departure && check.arrival
        ? `arrivée ${formatTime(check.arrival)} (départ ${formatTime(check.departure)})`
        : 'trajet confirmé';
    lines.push(`🚆 Aller : ${times}`);

    if (check.boardings.length > 0) {
      lines.push('Montées possibles (quai affiché en gare) :');
      for (const boarding of check.boardings) {
        lines.push(`• ${boarding.stationName} — ${clockTime(boarding.departure)}`);
      }
    }
    for (const disruption of check.disruptions) lines.push(`⚠️ ${disruption}`);
  }

  if (returns) {
    const list =
      returns.length > 0
        ? returns
            .map((train) => `${formatTime(train.departure)} → ${formatTime(train.arrival)}`)
            .join(', ')
        : "aucun train direct après l'heure demandée";
    lines.push(`🔁 Retour : ${list}`);
  }

  return clampToWhatsApp(lines.join('\n'));
}

// Short transit alert about the train to the outing start.
export function formatTransitAlert(
  plan: Pick<OutingPlan, 'station' | 'date'>,
  check: JourneyCheck,
): string {
  const day = formatDay(plan.date);
  let message: string;

  if (check.status === 'no_journey') {
    message = `❌ Aucun train trouvé le ${day} pour ${plan.station.name}.`;
  } else if (check.status === 'disrupted') {
    const details = check.disruptions.length > 0 ? ` : ${check.disruptions.join(' ; ')}` : '';
    message = `⚠️ Trains perturbés le ${day} vers ${plan.station.name}${details}`;
  } else {
    const times =
      check.departure && check.arrival
        ? `Départ ${formatTime(check.departure)}, arrivée ${formatTime(check.arrival)}.`
        : 'Trajet confirmé.';
    message = `✅ Trains OK le ${day} vers ${plan.station.name}. ${times}`;
  }

  return clampToWhatsApp(message);
}
