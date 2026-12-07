import { get as getBlob, list as listBlobs, put as putBlob } from '@vercel/blob';
import type { OutingPlan } from './planner';
import type { GroupId } from './types';

// One small backend interface keeps plans, pacer requests and publish markers
// on the same durable storage. JSON documents only, no need for a database.
export type StoreBackend = {
  get(path: string): Promise<string | null>;
  put(path: string, body: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
};

const PLAN_PREFIX = 'club/plans/';
const PACER_PREFIX = 'club/pacers/';
const ANSWER_PREFIX = 'club/answers/';
const SENT_PREFIX = 'club/sent/';
const LATEST_PREFIX = 'club/latest/';
const GPX_PREFIX = 'club/gpx/';
export const TRANSIT_INDEX_BLOB_PATH = 'club/transit-index.json';

function planPath(id: string): string {
  return `${PLAN_PREFIX}${id}.json`;
}

function gpxPath(id: string): string {
  return `${GPX_PREFIX}${safeSegment(id)}.gpx`;
}

function pacerPath(planId: string): string {
  return `${PACER_PREFIX}${planId}.json`;
}

// One document per answer: two pacers replying at the same time must not
// overwrite each other's read-modify-write of the shared request document.
function answerPath(planId: string, recipientId: string): string {
  return `${ANSWER_PREFIX}${safeSegment(planId)}/${safeSegment(recipientId)}.json`;
}

// A slash or a query character in an alert key would create another path
// segment and make the marker unreadable; encode just those characters so the
// usual `club/sent/publish_outing-<planId>.json` path stays literal.
function safeSegment(value: string): string {
  return value.replace(/[\\/#?%]/g, (character) => {
    return `%${character.charCodeAt(0).toString(16).toUpperCase()}`;
  });
}

function sentPath(tool: string, planId: string): string {
  return `${SENT_PREFIX}${safeSegment(tool)}-${safeSegment(planId)}.json`;
}

// ----- Backends ------------------------------------------------------------

// shortcut: memory backend for dev and tests only
const memoryDocuments = new Map<string, string>();

const memoryBackend: StoreBackend = {
  async get(path) {
    return memoryDocuments.get(path) ?? null;
  },
  async put(path, body) {
    memoryDocuments.set(path, body);
  },
  async list(prefix) {
    return [...memoryDocuments.keys()].filter((path) => path.startsWith(prefix));
  },
};

function createBlobBackend(token: string): StoreBackend {
  return {
    async get(path) {
      const result = await getBlob(path, { access: 'private', token, useCache: false });
      if (!result || result.statusCode !== 200) return null;
      return new Response(result.stream).text();
    },
    async put(path, body) {
      await putBlob(path, body, {
        access: 'private',
        token,
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: 'application/json',
        cacheControlMaxAge: 60,
      });
    },
    async list(prefix) {
      const paths: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await listBlobs({ prefix, token, cursor, limit: 1000 });
        for (const blob of page.blobs) paths.push(blob.pathname);
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return paths;
    },
  };
}

let backendOverride: StoreBackend | null = null;
let blobBackendCache: { token: string; backend: StoreBackend } | null = null;

// Chosen at call time: a deployment with a Blob token is durable across cold
// starts, a local dev or test process keeps everything in memory.
function getBackend(): StoreBackend {
  if (backendOverride) return backendOverride;

  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return memoryBackend;

  if (blobBackendCache?.token !== token) {
    blobBackendCache = { token, backend: createBlobBackend(token) };
  }
  return blobBackendCache.backend;
}

export function setStoreBackendForTests(backend: StoreBackend | null): void {
  backendOverride = backend;
  planCache.clear();
}

export function resetStoreForTests(): void {
  backendOverride = null;
  blobBackendCache = null;
  memoryDocuments.clear();
  planCache.clear();
}

export function clearMemoryDocumentsForTests(prefix: string): void {
  for (const path of [...memoryDocuments.keys()]) {
    if (path.startsWith(prefix)) memoryDocuments.delete(path);
  }
}

export async function readStoreDocument(path: string): Promise<string | null> {
  return getBackend().get(path);
}

// ----- Plans ---------------------------------------------------------------

// Read-through cache: eve's approval prompt is synchronous, so it reads the
// plan here while tools always await getPlan. savePlan fills it first, which
// covers the normal "plan_outing then publish_outing" turn.
const planCache = new Map<string, OutingPlan>();

export async function savePlan(plan: OutingPlan): Promise<void> {
  planCache.set(plan.id, plan);
  await getBackend().put(planPath(plan.id), JSON.stringify(plan));
}

export async function getPlan(id: string): Promise<OutingPlan | undefined> {
  const cached = planCache.get(id);
  if (cached) return cached;

  const body = await getBackend().get(planPath(id));
  if (!body) return undefined;

  const plan = JSON.parse(body) as OutingPlan;
  planCache.set(id, plan);
  return plan;
}

// Synchronous view for the approval prompts, which cannot await.
export function getCachedPlan(id: string): OutingPlan | undefined {
  return planCache.get(id);
}

// ----- Organizer GPX -------------------------------------------------------

// The organizer's raw file, kept until plan_outing reads it back. The id is a
// fresh UUID generated when the document arrives on Telegram.
export async function saveGpx(id: string, content: string): Promise<void> {
  await getBackend().put(gpxPath(id), content);
}

export async function getGpx(id: string): Promise<string | null> {
  return getBackend().get(gpxPath(id));
}

// ----- Pacer requests ------------------------------------------------------

export type PacerAnswer = 'pending' | 'yes' | 'no';

export type PacerRequest = {
  pacer: string;
  group: GroupId | null;
  answer: PacerAnswer;
};

// Keyed by the active channel recipient id (Telegram chat id or WhatsApp number).
export type PacerRequests = {
  date: string;
  station: string;
  requests: Record<string, PacerRequest>;
};

type StoredPacerRequests = PacerRequests & { savedAt: number };

function parseStoredPacerRequests(body: string): StoredPacerRequests | null {
  try {
    const parsed = JSON.parse(body) as Partial<StoredPacerRequests>;
    if (typeof parsed.date !== 'string' || typeof parsed.station !== 'string') return null;
    if (!parsed.requests || typeof parsed.requests !== 'object') return null;
    return {
      date: parsed.date,
      station: parsed.station,
      requests: parsed.requests,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export async function savePacerRequests(
  planId: string,
  requests: PacerRequests,
): Promise<void> {
  const backend = getBackend();
  const path = pacerPath(planId);

  // Keep the first save time: answering an older request must not make it the
  // "most recent plan" for the next reply.
  let savedAt = Date.now();
  const existing = await backend.get(path);
  if (existing) {
    const previous = parseStoredPacerRequests(existing);
    if (previous?.savedAt) savedAt = previous.savedAt;
  }

  const stored: StoredPacerRequests = { ...requests, savedAt };
  await backend.put(path, JSON.stringify(stored));
}

export async function savePacerAnswer(
  planId: string,
  recipientId: string,
  answer: PacerAnswer,
): Promise<void> {
  await getBackend().put(
    answerPath(planId, recipientId),
    JSON.stringify({ answer, answeredAt: Date.now() }),
  );
}

async function readPacerAnswer(
  planId: string,
  recipientId: string,
): Promise<PacerAnswer | undefined> {
  const body = await getBackend().get(answerPath(planId, recipientId));
  if (!body) return undefined;
  try {
    const parsed = JSON.parse(body) as { answer?: unknown };
    if (parsed.answer === 'pending' || parsed.answer === 'yes' || parsed.answer === 'no') {
      return parsed.answer;
    }
  } catch {
    // Ignore a malformed answer document and keep the base request answer.
  }
  return undefined;
}

export async function getPacerRequests(planId: string): Promise<PacerRequests | undefined> {
  const body = await getBackend().get(pacerPath(planId));
  if (!body) return undefined;

  const stored = parseStoredPacerRequests(body);
  if (!stored) return undefined;

  // Overlay the per-answer documents on the base request document.
  const requests: Record<string, PacerRequest> = {};
  await Promise.all(
    Object.entries(stored.requests).map(async ([recipientId, request]) => {
      const answer = await readPacerAnswer(planId, recipientId);
      requests[recipientId] = answer ? { ...request, answer } : request;
    }),
  );
  return { date: stored.date, station: stored.station, requests };
}

// The most recent plan wins: a pacer answering an old request still updates the
// outing the club talked about last.
export async function findPendingRequestFor(
  senderId: string,
): Promise<({ planId: string; id: string } & PacerRequest) | undefined> {
  const backend = getBackend();
  const paths = await backend.list(PACER_PREFIX);

  const stored = (
    await Promise.all(
      paths.map(async (path) => {
        const body = await backend.get(path);
        if (!body) return null;
        const requests = parseStoredPacerRequests(body);
        if (!requests) return null;
        const planId = path.slice(PACER_PREFIX.length, -'.json'.length);
        return { planId, requests };
      }),
    )
  )
    .filter((entry): entry is { planId: string; requests: StoredPacerRequests } => entry !== null)
    .sort((left, right) => left.requests.savedAt - right.requests.savedAt);

  // Newest document last: walk backwards like the previous Map insertion order.
  for (const { planId, requests } of stored.reverse()) {
    const entry = requests.requests[senderId];
    if (entry?.answer !== 'pending') continue;

    const answer = await readPacerAnswer(planId, senderId);
    if (answer && answer !== 'pending') continue;
    return { planId, id: senderId, ...entry, answer: answer ?? entry.answer };
  }
  return undefined;
}

export function resetPacerStateForTests(): void {
  clearMemoryDocumentsForTests(PACER_PREFIX);
  clearMemoryDocumentsForTests(ANSWER_PREFIX);
}

// ----- Publish markers -----------------------------------------------------

export async function wasSent(planId: string, tool: string): Promise<boolean> {
  return (await getBackend().get(sentPath(tool, planId))) !== null;
}

export async function markSent(planId: string, tool: string): Promise<void> {
  await getBackend().put(sentPath(tool, planId), JSON.stringify({ sentAt: Date.now() }));
}

// A changed outing is a new plan: the old page must point members to the new one.
// Keyed by station and day: two outings from different stations the same day stay apart.
function latestPath(stationId: string, day: string): string {
  return `${LATEST_PREFIX}${safeSegment(stationId)}/${safeSegment(day)}.json`;
}

export async function markLatestOuting(plan: OutingPlan): Promise<void> {
  await getBackend().put(
    latestPath(plan.station.id, plan.date.slice(0, 10)),
    JSON.stringify({ planId: plan.id }),
  );
}

export async function getLatestOuting(stationId: string, day: string): Promise<string | null> {
  // The marker only adds a banner: an unreadable one must not break the page.
  try {
    const raw = await getBackend().get(latestPath(stationId, day));
    return raw ? ((JSON.parse(raw) as { planId?: string }).planId ?? null) : null;
  } catch {
    return null;
  }
}

export function clearSentMarkersForTests(): void {
  clearMemoryDocumentsForTests(SENT_PREFIX);
}
