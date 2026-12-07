import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutingPlan } from '../../lib/club/planner';
import {
  findPendingRequestFor,
  getLatestOuting,
  getPacerRequests,
  getPlan,
  markLatestOuting,
  markSent,
  resetStoreForTests,
  savePacerRequests,
  savePlan,
  setStoreBackendForTests,
  wasSent,
  type PacerRequests,
  type StoreBackend,
} from '../../lib/club/store';

function plan(id: string): OutingPlan {
  return {
    id,
    station: {
      id: 'stop_area:SNCF:87686006',
      name: 'Paris Gare de Lyon',
      lat: 48.844305,
      lon: 2.374437,
    },
    date: '2026-12-05T09:00',
    maxTempC: 18,
    weatherNote: null,
    loops: [],
    groups: [],
  };
}

function requests(answer: 'pending' | 'yes'): PacerRequests {
  return {
    date: '2026-12-05',
    station: 'Paris Gare de Lyon',
    requests: {
      '111': { pacer: 'Alice', group: 'intermediate', answer },
    },
  };
}

function fakeBackend(): StoreBackend & { documents: Map<string, string> } {
  const documents = new Map<string, string>();
  return {
    documents,
    async get(path) {
      return documents.get(path) ?? null;
    },
    async put(path, body) {
      documents.set(path, body);
    },
    async list(prefix) {
      return [...documents.keys()].filter((path) => path.startsWith(prefix));
    },
  };
}

let previousToken: string | undefined;

beforeEach(() => {
  previousToken = process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  resetStoreForTests();
});

afterEach(() => {
  resetStoreForTests();
  vi.restoreAllMocks();
  if (previousToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
  else process.env.BLOB_READ_WRITE_TOKEN = previousToken;
});

describe('memory backend', () => {
  it('stores and reads a plan', async () => {
    await savePlan(plan('plan-1'));

    expect(await getPlan('plan-1')).toEqual(plan('plan-1'));
    expect(await getPlan('missing')).toBeUndefined();
  });

  it('records sent markers per tool', async () => {
    expect(await wasSent('plan-1', 'publish_outing')).toBe(false);

    await markSent('plan-1', 'publish_outing');

    expect(await wasSent('plan-1', 'publish_outing')).toBe(true);
    expect(await wasSent('plan-1', 'send_alert')).toBe(false);
  });
});

describe('store backend contract', () => {
  it('uses the documented Blob paths', async () => {
    const backend = fakeBackend();
    setStoreBackendForTests(backend);

    await savePlan(plan('plan-1'));
    await savePacerRequests('plan-1', requests('pending'));
    await markSent('plan-1', 'publish_outing');

    expect([...backend.documents.keys()].sort()).toEqual([
      'club/pacers/plan-1.json',
      'club/plans/plan-1.json',
      'club/sent/publish_outing-plan-1.json',
    ]);
    expect(await getPlan('plan-1')).toEqual(plan('plan-1'));
    expect(await getPacerRequests('plan-1')).toEqual(requests('pending'));
  });

  it('keeps the most recent plan for pending pacer replies', async () => {
    setStoreBackendForTests(fakeBackend());
    const now = vi.spyOn(Date, 'now');

    now.mockReturnValue(1_000);
    await savePacerRequests('plan-old', requests('pending'));
    now.mockReturnValue(2_000);
    await savePacerRequests('plan-new', requests('pending'));

    const pending = await findPendingRequestFor('111');
    expect(pending?.planId).toBe('plan-new');
    expect(pending?.pacer).toBe('Alice');
  });

  it('does not bump the save time when a pacer answers', async () => {
    const backend = fakeBackend();
    setStoreBackendForTests(backend);
    const now = vi.spyOn(Date, 'now');

    now.mockReturnValue(1_000);
    await savePacerRequests('plan-1', requests('pending'));
    now.mockReturnValue(9_000);
    await savePacerRequests('plan-1', requests('yes'));

    const stored = JSON.parse(backend.documents.get('club/pacers/plan-1.json') ?? '{}');
    expect(stored.savedAt).toBe(1_000);
    expect((await getPacerRequests('plan-1'))?.requests['111'].answer).toBe('yes');
    expect(await findPendingRequestFor('111')).toBeUndefined();
  });
});

describe('latest outing marker', () => {
  afterEach(() => {
    setStoreBackendForTests(null);
    resetStoreForTests();
  });

  it('keeps outings from different stations on the same day apart', async () => {
    setStoreBackendForTests(fakeBackend());
    const chantilly = plan('plan-chantilly');
    const senlis = { ...plan('plan-senlis'), station: { ...chantilly.station, id: 'stop_area:SNCF:87276006' } };

    await markLatestOuting(chantilly);
    await markLatestOuting(senlis);

    expect(await getLatestOuting(chantilly.station.id, '2026-12-05')).toBe('plan-chantilly');
    expect(await getLatestOuting(senlis.station.id, '2026-12-05')).toBe('plan-senlis');
  });

  it('returns null when the marker cannot be read', async () => {
    const backend = fakeBackend();
    setStoreBackendForTests(backend);
    await markLatestOuting(plan('plan-1'));
    for (const key of backend.documents.keys()) backend.documents.set(key, 'not json');

    expect(await getLatestOuting('stop_area:SNCF:87686006', '2026-12-05')).toBeNull();
  });
});
