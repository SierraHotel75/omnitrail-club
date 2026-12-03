import { formatDay, formatTime, groupLabel } from './format';
import { parseCsvLine } from './gtfs-index';
import { LOOP_OF } from './pace';
import type { OutingPlan } from './planner';
import {
  findPendingRequestFor,
  getPacerRequests,
  savePacerRequests,
  type PacerAnswer,
} from './store';
import type { GroupId } from './types';

export type PacerStatus = 'available' | 'maybe' | 'unavailable';

export type PacerSlot = {
  date: string; // YYYY-MM-DD
  pacer: string;
  status: PacerStatus;
  group: GroupId | null;
  longRun: boolean;
  phone?: string;
};

const GROUP_BY_CELL: { match: string; group: GroupId }[] = [
  { match: 'decouverte', group: 'discovery' },
  { match: 'easy', group: 'easy' },
  { match: 'intermediaire', group: 'intermediate' },
  { match: 'fast', group: 'fast' },
];

// Accent-, case- and space-insensitive: the sheet writes "Chloé", the env
// `Chloe`, and both must find the same pacer.
export function normalizePacerName(value: string): string {
  return normalizeText(value).replace(/\s+/g, '');
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

// shortcut: Google CSV export date format assumed, check on the real sheet
function parseDateHeader(cell: string): string | null {
  const value = cell.trim().replace(/^\uFEFF/, '');
  if (!value) return null;

  const french = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (french) {
    return `${french[3]}-${pad(Number(french[2]))}-${pad(Number(french[1]))}`;
  }

  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  // Excel serial dates (days since 1899-12-30).
  if (/^\d{5}(?:\.0+)?$/.test(value)) {
    const instant = new Date(Date.UTC(1899, 11, 30) + Number(value) * 24 * 3600 * 1000);
    return `${instant.getUTCFullYear()}-${pad(instant.getUTCMonth() + 1)}-${pad(instant.getUTCDate())}`;
  }

  return null;
}

function isSaturday(date: string): boolean {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 6;
}

type CellReading = { status: PacerStatus; group: GroupId | null } | null;

function readPacerCell(raw: string): CellReading {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const normalized = normalizeText(trimmed);
  if (/peut[- ]?etre/.test(normalized)) return { status: 'maybe', group: null };
  if (/pas\s*dispo|indispo/.test(normalized)) return { status: 'unavailable', group: null };

  // Strip the long-run suffix before mapping the pace group.
  const withoutSuffix = normalized.replace(/\bsl\b/g, '').trim();
  const group = GROUP_BY_CELL.find((entry) => withoutSuffix.includes(entry.match))?.group;
  if (!group) return null;

  return { status: 'available', group };
}

export function parsePacerSheet(csv: string): PacerSlot[] {
  const rows = csv
    .split(/\r?\n/)
    .map((line) => parseCsvLine(line))
    .filter((cells) => cells.some((cell) => cell.trim() !== ''));

  // The real export has title rows above the header: find the `Pacer` cell.
  const headerIndex = rows.findIndex((cells) =>
    cells.some((cell) => normalizePacerName(cell) === 'pacer'),
  );
  if (headerIndex === -1) return [];

  const header = rows[headerIndex];
  const nameColumn = header.findIndex((cell) => normalizePacerName(cell) === 'pacer');
  const phoneColumn = header.findIndex((cell) => {
    const name = normalizePacerName(cell);
    return name === 'telephone' || name === 'tel' || name === 'phone';
  });

  const dateColumns: { column: number; date: string }[] = [];
  header.forEach((cell, column) => {
    if (column === nameColumn || column === phoneColumn) return;
    const date = parseDateHeader(cell);
    if (date) dateColumns.push({ column, date });
  });

  const slots: PacerSlot[] = [];
  for (const cells of rows.slice(headerIndex + 1)) {
    const pacer = cells[nameColumn]?.trim();
    if (!pacer) continue;

    for (const { column, date } of dateColumns) {
      const reading = readPacerCell(cells[column] ?? '');
      if (!reading) continue;

      const slot: PacerSlot = {
        date,
        pacer,
        status: reading.status,
        group: reading.group,
        longRun: /\bSL\b/i.test(cells[column] ?? '') || isSaturday(date),
      };
      const phone = phoneColumn === -1 ? '' : cells[phoneColumn]?.trim();
      if (phone) slot.phone = phone;
      slots.push(slot);
    }
  }

  return slots;
}

// Saturday long runs are the priority use case; Tuesday trail runs go through
// the same filter.
export function availablePacers(
  slots: PacerSlot[],
  date: string,
): { pacer: string; group: GroupId }[] {
  const day = date.slice(0, 10);
  const seen = new Set<string>();
  const available: { pacer: string; group: GroupId }[] = [];

  for (const slot of slots) {
    if (slot.date !== day || slot.status !== 'available' || !slot.group) continue;
    const key = normalizePacerName(slot.pacer);
    if (seen.has(key)) continue;
    seen.add(key);
    available.push({ pacer: slot.pacer, group: slot.group });
  }

  return available;
}

export function maybePacers(slots: PacerSlot[], date: string): string[] {
  const day = date.slice(0, 10);
  const seen = new Set<string>();
  const names: string[] = [];

  for (const slot of slots) {
    if (slot.date !== day || slot.status !== 'maybe') continue;
    const key = normalizePacerName(slot.pacer);
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(slot.pacer);
  }

  return names;
}

// CLUB_PACERS is `Prénom:<Telegram chat id>,...` (or WhatsApp numbers when
// CLUB_CHANNEL=whatsapp). A pacer with no entry is reported to the organizer.
export function pacerPhone(
  name: string,
  env: string | undefined = process.env.CLUB_PACERS,
): string | null {
  if (!env) return null;
  const wanted = normalizePacerName(name);

  for (const entry of env.split(',')) {
    const value = entry.trim();
    if (!value) continue;
    const separator = value.lastIndexOf(':');
    if (separator === -1) continue;
    const label = value.slice(0, separator);
    const recipient = value.slice(separator + 1).trim();
    if (recipient && normalizePacerName(label) === wanted) return recipient;
  }

  return null;
}

// Optional `Téléphone` column first, then CLUB_PACERS.
export function pacerRecipient(
  slots: PacerSlot[],
  name: string,
  date: string,
  env: string | undefined = process.env.CLUB_PACERS,
): string | null {
  const day = date.slice(0, 10);
  const wanted = normalizePacerName(name);
  const sheetPhone = slots.find(
    (slot) =>
      slot.date === day &&
      slot.phone &&
      normalizePacerName(slot.pacer) === wanted,
  )?.phone;

  return sheetPhone ?? pacerPhone(name, env);
}

export function formatPacerInvite(plan: OutingPlan, pacer: string, group: GroupId): string {
  const loop = plan.loops.find((item) => item.loop === LOOP_OF[group]);
  const pace = plan.groups.find((item) => item.group === group);
  const km = loop ? loop.actualKm.toFixed(1).replace('.', ',') : '?';
  const finish = pace?.finishTime ?? '—';
  return (
    `Salut ${pacer} ! Sortie ${plan.station.name} le ${formatDay(plan.date)}, ` +
    `départ ${formatTime(plan.date)}, tu encadres le groupe ${groupLabel(group)} ` +
    `(${km} km, fin vers ${finish}). Tu valides ? Réponds OUI ou NON.`
  );
}

function parseAnswer(text: string): Exclude<PacerAnswer, 'pending'> | null {
  const normalized = normalizeText(text);
  if (/^(oui|yes|ok)\b/.test(normalized)) return 'yes';
  if (/^(non|no)\b/.test(normalized)) return 'no';
  return null;
}

// Records a pacer reply without calling the model. Returns null when the text
// is not an OUI/NON answer to a pending request, so the channel keeps its usual
// organizer/denied behaviour.
export async function recordPacerReply(
  senderId: string,
  text: string,
): Promise<{ reply: string; organizerSummary: string } | null> {
  const pending = await findPendingRequestFor(senderId);
  if (!pending) return null;

  const answer = parseAnswer(text);
  if (!answer) return null;

  const stored = await getPacerRequests(pending.planId);
  const entry = stored?.requests[senderId];
  if (!stored || !entry) return null;

  entry.answer = answer;
  await savePacerRequests(pending.planId, stored);

  const requests = Object.values(stored.requests);
  const answered = requests.filter((request) => request.answer !== 'pending').length;
  const icon = answer === 'yes' ? '✅' : '❌';
  const label = entry.group ? groupLabel(entry.group) : 'groupe non précisé';

  return {
    reply: "Merci, c'est noté !",
    organizerSummary:
      `${entry.pacer} : ${icon} (${label}). ` +
      `Réponses : ${answered}/${requests.length}.`,
  };
}
