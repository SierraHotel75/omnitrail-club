import type { GroupPlan, OutingPlan } from './planner';
import type { JourneyCheck } from './transit';
import type { GroupId } from './types';

const GROUP_LABEL: Record<GroupId, string> = {
  easy: 'Easy',
  intermediate: 'Intermediate',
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

function formatDay(date: string): string {
  const { year, month, day } = parseLocal(date);
  return dateFormatter.format(new Date(Date.UTC(year, month - 1, day)));
}

function formatTime(date: string): string {
  const { hour, minute } = parseLocal(date);
  return `${hour} h ${String(minute).padStart(2, '0')}`;
}

// 10.2 -> "10,2" (French decimal comma).
function decimal(value: number, digits = 1): string {
  return value.toFixed(digits).replace('.', ',');
}

// 1000 -> "1 L", 1500 -> "1,5 L", 750 -> "0,75 L".
function liters(ml: number): string {
  const value = Number((ml / 1000).toFixed(2));
  return `${String(value).replace('.', ',')} L`;
}

// 1.26 h -> "~1 h 16", 0.75 h -> "~45 min".
function duration(hours: number): string {
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `~${m} min`;
  return m === 0 ? `~${h} h` : `~${h} h ${String(m).padStart(2, '0')}`;
}

function waterPointsLine(group: GroupPlan): string {
  if (group.waterPoints.length === 0) return "🚰 Aucun point d'eau trouvé";

  const shown = group.waterPoints
    .slice(0, MAX_WATER_POINTS_SHOWN)
    .map((point) => `km ${decimal(point.kmFromStart)} ${point.name}`);
  const hidden = group.waterPoints.length - shown.length;
  const list = hidden > 0 ? `${shown.join(', ')}, … et ${hidden} autres` : shown.join(', ');
  return `🚰 Points d'eau : ${list}`;
}

function formatGroup(group: GroupPlan): string {
  const supplies = group.supplies;
  const food =
    supplies.foodKcal === 0
      ? '🍫 Nourriture : aucune (moins d’une heure)'
      : `🍫 Nourriture : ${supplies.foodKcal} kcal (${supplies.gels} gel${supplies.gels > 1 ? 's' : ''})`;

  return [
    `*${GROUP_LABEL[group.group]} — ${decimal(group.actualKm)} km, D+ ${Math.round(group.elevationGainM)} m, ${duration(group.estimatedTimeHours)}*`,
    `💧 Eau : ${liters(supplies.waterCarryMl)} au départ (${liters(supplies.waterTotalMl)} sur la sortie)`,
    food,
    waterPointsLine(group),
  ].join('\n');
}

function clampToWhatsApp(message: string): string {
  return message.length <= MAX_MESSAGE_CHARS
    ? message
    : `${message.slice(0, MAX_MESSAGE_CHARS - 1)}…`;
}

// Full outing plan as a WhatsApp message (French, WhatsApp markdown).
export function formatOutingPlan(plan: OutingPlan): string {
  const lines = [`*${plan.station.name} — ${formatDay(plan.date)}, ${formatTime(plan.date)}*`];
  if (plan.weatherNote) lines.push(`⚠️ ${plan.weatherNote}`);

  const blocks = plan.groups.map(formatGroup);
  return clampToWhatsApp([lines.join('\n'), ...blocks].join('\n\n'));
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
    message = `⚠️ Trains perturbés le ${day} depuis ${plan.station.name}${details}`;
  } else {
    const times =
      check.departure && check.arrival
        ? `Départ ${formatTime(check.departure)}, arrivée ${formatTime(check.arrival)}.`
        : 'Trajet confirmé.';
    message = `✅ Trains OK le ${day} depuis ${plan.station.name}. ${times}`;
  }

  return clampToWhatsApp(message);
}
