import { getDeps, type ClubDeps } from './deps';
import { planOuting } from './planner';
import type { StationCandidate } from './transit';

export type CanaryStep = {
  name: string;
  ok: boolean;
  ms: number;
  detail?: string;
};

export type CanaryReport = {
  ok: boolean;
  steps: CanaryStep[];
};

// The plan step exercises ORS/Overpass even when the transit index is down, so
// a broken index cannot hide a broken planner. Chantilly-Gouvieux is the club's
// usual station; the coordinates only seed the round trip.
const FALLBACK_STATION: StationCandidate = {
  id: 'stop_area:SNCF:87686006',
  name: 'Chantilly-Gouvieux',
  lat: 49.17,
  lon: 2.47,
};

const MS_PER_DAY = 24 * 3600 * 1000;
const PARIS_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// Next Sunday 09:00 Europe/Paris, as planner/transit local "YYYY-MM-DDTHH:mm".
// Sunday itself rolls to the following week so the date is always upcoming.
export function nextSundayAtNine(nowMs: number): string {
  const parts: Record<string, string> = {};
  for (const part of PARIS_DAY.formatToParts(new Date(nowMs))) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  const today = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  const weekday = new Date(today).getUTCDay();
  const daysUntilSunday = (7 - weekday) % 7 || 7;
  const target = new Date(today + daysUntilSunday * MS_PER_DAY);
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(target.getUTCDate())}` +
    'T09:00'
  );
}

async function measure(
  name: string,
  fn: () => Promise<{ ok?: boolean; detail?: string }>,
): Promise<CanaryStep> {
  const started = Date.now();
  try {
    const result = await fn();
    return {
      name,
      ok: result.ok ?? true,
      ms: Date.now() - started,
      ...(result.detail === undefined ? {} : { detail: result.detail }),
    };
  } catch (error) {
    return {
      name,
      ok: false,
      ms: Date.now() - started,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

async function findCanaryStation(deps: ClubDeps): Promise<StationCandidate> {
  const stations = await deps.transit.findStations('Chantilly');
  const station = stations[0];
  if (!station) throw new Error('Aucune gare trouvée pour « Chantilly ».');
  return station;
}

// Cheap health probe: loads the transit index through a station search, no ORS
// or Overpass call, so the public route costs nothing per hit.
export async function checkTransitIndex(deps: ClubDeps = getDeps()): Promise<CanaryStep> {
  return measure('transit_index', async () => ({
    detail: (await findCanaryStation(deps)).name,
  }));
}

// Daily production canary: exercises the real dependencies the unit tests stub,
// one step at a time, without spending a model token.
export async function runCanary(
  deps: ClubDeps = getDeps(),
  now = () => Date.now(),
): Promise<CanaryReport> {
  let station = FALLBACK_STATION;

  const transitIndex = await measure('transit_index', async () => {
    station = await findCanaryStation(deps);
    return { detail: station.name };
  });

  const arriveBy = nextSundayAtNine(now());

  const journey = await measure('journey', async () => {
    // A valid no_journey (track works) means the lookup works: only a throw fails.
    const check = await deps.transit.checkJourney({ stationId: station.id, arriveBy });
    return { detail: check.status };
  });

  const plan = await measure('plan', async () => {
    const outing = await planOuting(
      { station, date: arriveBy, loopsKm: { main: 8 } },
      deps.planner,
    );
    const loop = outing.loops.find((candidate) => candidate.loop === 'main');
    if (!loop || loop.actualKm <= 0) throw new Error('Aucune boucle générée.');
    // The planner degrades silently without Overpass; the canary must not.
    if (outing.waterDataUnavailable) throw new Error('Overpass indisponible : aucun point d’eau.');
    return {
      detail: `${loop.actualKm.toFixed(1)} km, ${loop.waterPoints.length} point(s) d'eau`,
    };
  });

  const steps = [transitIndex, journey, plan];
  return { ok: steps.every((step) => step.ok), steps };
}

// Straight Bot API call, not an agent session: `to(telegram).send` hands the text
// to the model inside the organizer's open chat, so it may never be posted, and an
// alert must not depend on the model being up. The token stays out of errors.
export async function sendTelegramAlert(
  chatId: string,
  text: string,
  deps: { token?: string; fetch?: typeof fetch } = {},
): Promise<void> {
  const token = deps.token ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN est absent : alerte canary non envoyée.');
  const response = await (deps.fetch ?? fetch)(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  if (!response.ok) throw new Error(`Telegram sendMessage a échoué (HTTP ${response.status}).`);
}

function formatStep(symbol: '✅' | '❌', step: CanaryStep): string {
  const detail = step.detail === undefined ? '' : ` : ${step.detail}`;
  return `${symbol} ${step.name} (${step.ms} ms)${detail}`;
}

// French organizer-facing alert: failures first, then the steps that passed.
export function formatCanaryAlert(report: CanaryReport): string {
  const failed = report.steps.filter((step) => !step.ok);
  const passed = report.steps.filter((step) => step.ok);
  const header =
    failed.length === 0
      ? '✅ Canary OmniTrail : tout est vert'
      : `⚠️ Canary OmniTrail : ${failed.length} étape${failed.length > 1 ? 's' : ''} en échec`;
  return [
    header,
    ...failed.map((step) => formatStep('❌', step)),
    ...passed.map((step) => formatStep('✅', step)),
  ].join('\n');
}
