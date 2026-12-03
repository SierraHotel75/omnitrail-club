import { ClubError } from './types';

const PRIM_BASE_URL = 'https://prim.iledefrance-mobilites.fr/marketplace/v2/navitia';

interface PrimPeriod {
  begin: string;
  end: string;
}

interface PrimMessage {
  text?: string;
  channel?: { types?: string[] };
}

interface PrimDisruption {
  id?: string;
  tags?: string[];
  application_periods?: PrimPeriod[];
  messages?: PrimMessage[];
}

interface PrimLineReport {
  line?: {
    physical_modes?: { id?: string }[];
    links?: { type?: string; id?: string }[];
  };
}

interface PrimResponse {
  disruptions?: PrimDisruption[];
  line_reports?: PrimLineReport[];
}

// Disruption ids attached to non-bus lines (runners come by train, metro or tram).
function railDisruptionIds(reports: PrimLineReport[]): Set<string> {
  const ids = new Set<string>();
  for (const { line } of reports) {
    if (line?.physical_modes?.every((mode) => mode.id === 'physical_mode:Bus')) continue;
    for (const link of line?.links ?? []) {
      if (link.type === 'disruption' && link.id) ids.add(link.id);
    }
  }
  return ids;
}

// "YYYY-MM-DDTHH:mm" (Paris local) -> "YYYYMMDDTHHmmss" (PRIM format).
function toPrimTime(value: string): string {
  return value.replace(/[-:]/g, '') + '00';
}

function overlaps(period: PrimPeriod, from: string, to: string): boolean {
  return period.begin <= to && period.end >= from;
}

// Published disruptions on a stop area that overlap [from, to], as French title texts.
export async function fetchStationDisruptions(opts: {
  stopAreaId: string;
  from: string;
  to: string;
  apiKey: string;
  fetchFn?: typeof fetch;
}): Promise<string[]> {
  const { stopAreaId, from, to, apiKey, fetchFn = globalThis.fetch } = opts;
  const stopArea = encodeURIComponent(`stop_area:${stopAreaId}`);
  const url = `${PRIM_BASE_URL}/stop_areas/${stopArea}/line_reports?count=50`;

  const response = await fetchFn(url, { headers: { apikey: apiKey } });
  if (!response.ok) {
    throw new ClubError(
      'PRIM_HTTP',
      `Le service d'informations trafic a renvoyé une erreur HTTP ${response.status}. Réessayez plus tard.`,
    );
  }

  const data = (await response.json()) as PrimResponse;
  const fromPrim = toPrimTime(from);
  const toPrim = toPrimTime(to);

  const railIds = railDisruptionIds(data.line_reports ?? []);
  const titles = new Set<string>();
  for (const disruption of data.disruptions ?? []) {
    if (!disruption.id || !railIds.has(disruption.id)) continue;
    if (disruption.tags?.includes('Ascenseur')) continue;
    if (!disruption.application_periods?.some((period) => overlaps(period, fromPrim, toPrim))) {
      continue;
    }

    const title = disruption.messages?.find((message) =>
      message.channel?.types?.includes('title'),
    )?.text;
    if (title) titles.add(title);
  }

  return [...titles];
}
