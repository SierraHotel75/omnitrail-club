import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  availablePacers,
  maybePacers,
  pacerPhone,
  parsePacerSheet,
  recordPacerReply,
} from '../../lib/club/pacers';
import {
  getPacerRequests,
  resetPacerStateForTests,
  savePacerRequests,
  setStoreBackendForTests,
  type StoreBackend,
} from '../../lib/club/store';

const csv = readFileSync(
  fileURLToPath(new URL('../fixtures/pacers-december.csv', import.meta.url)),
  'utf8',
);

beforeEach(() => {
  resetPacerStateForTests();
});

describe('parsePacerSheet', () => {
  it('skips rows above the header and reads synthetic pacer slots', () => {
    const slots = parsePacerSheet(csv);

    expect(slots).toContainEqual({
      date: '2026-12-05',
      pacer: 'Alice',
      status: 'available',
      group: 'intermediate',
      longRun: true,
    });
    expect(slots).toContainEqual({
      date: '2026-12-05',
      pacer: 'Bruno',
      status: 'available',
      group: 'fast',
      longRun: true,
    });
    expect(slots).toContainEqual({
      date: '2026-12-05',
      pacer: 'Chloé',
      status: 'available',
      group: 'discovery',
      longRun: true,
    });
    expect(slots).toContainEqual({
      date: '2026-12-01',
      pacer: 'Dédé',
      status: 'available',
      group: 'fast',
      longRun: false,
    });
  });

  it('maps maybe and unavailable cells, and drops empty cells', () => {
    const slots = parsePacerSheet(csv);

    expect(slots.find((slot) => slot.pacer === 'Émile' && slot.date === '2026-12-05')).toMatchObject({
      status: 'maybe',
      group: null,
    });
    expect(slots.find((slot) => slot.pacer === 'Bruno' && slot.date === '2026-12-08')).toMatchObject({
      status: 'unavailable',
      group: null,
    });
    expect(slots.some((slot) => slot.pacer === 'Chloé' && slot.date === '2026-12-01')).toBe(false);
  });
});

describe('availablePacers', () => {
  it('returns only available pacers for the requested day', () => {
    const slots = parsePacerSheet(csv);

    expect(availablePacers(slots, '2026-12-05')).toEqual([
      { pacer: 'Alice', group: 'intermediate' },
      { pacer: 'Bruno', group: 'fast' },
      { pacer: 'Chloé', group: 'discovery' },
    ]);
    expect(availablePacers(slots, '2026-12-08')).toEqual([
      { pacer: 'Dédé', group: 'intermediate' },
    ]);
    expect(availablePacers(slots, '2026-12-06')).toEqual([]);
  });

  it('lists maybe pacers for the organizer report', () => {
    const slots = parsePacerSheet(csv);

    expect(maybePacers(slots, '2026-12-05')).toEqual(['Émile']);
    expect(maybePacers(slots, '2026-12-08')).toEqual(['Alice']);
  });
});

describe('pacerPhone', () => {
  it('matches a name without accents, case or spaces', () => {
    const env = 'Chloé:333, Alice: 111';

    expect(pacerPhone('Chloe', env)).toBe('333');
    expect(pacerPhone('  chloé ', env)).toBe('333');
    expect(pacerPhone('ALICE', env)).toBe('111');
  });

  it('returns null for an unknown pacer or an empty list', () => {
    expect(pacerPhone('Inconnu', 'Chloé:333')).toBeNull();
    expect(pacerPhone('Chloé', '')).toBeNull();
    expect(pacerPhone('Chloé', undefined)).toBeNull();
  });
});

describe('recordPacerReply', () => {
  it('records OUI and builds the organizer summary', async () => {
    await savePacerRequests('plan-p1', {
      date: '2026-12-05',
      station: 'Paris Gare de Lyon',
      requests: {
        '333': { pacer: 'Chloé', group: 'discovery', answer: 'pending' },
        '111': { pacer: 'Alice', group: 'intermediate', answer: 'pending' },
      },
    });

    const result = await recordPacerReply('333', 'Oui !');

    expect(result?.reply).toBe("Merci, c'est noté !");
    expect(result?.organizerSummary).toBe(
      'Chloé : ✅ (Découverte). Réponses : 1/2.',
    );
    expect((await getPacerRequests('plan-p1'))?.requests['333'].answer).toBe('yes');
  });

  it('records "non merci" as no', async () => {
    await savePacerRequests('plan-p2', {
      date: '2026-12-05',
      station: 'Paris Gare de Lyon',
      requests: {
        '111': { pacer: 'Alice', group: 'intermediate', answer: 'pending' },
      },
    });

    const result = await recordPacerReply('111', 'non merci');

    expect(result?.organizerSummary).toBe(
      'Alice : ❌ (Intermédiaire). Réponses : 1/1.',
    );
    expect((await getPacerRequests('plan-p2'))?.requests['111'].answer).toBe('no');
  });

  it('ignores an unrelated message from a pending pacer', async () => {
    await savePacerRequests('plan-p3', {
      date: '2026-12-05',
      station: 'Paris Gare de Lyon',
      requests: {
        '111': { pacer: 'Alice', group: 'intermediate', answer: 'pending' },
      },
    });

    expect(await recordPacerReply('111', 'quel temps demain ?')).toBeNull();
    expect((await getPacerRequests('plan-p3'))?.requests['111'].answer).toBe('pending');
  });

  it('ignores a sender with no pending request', async () => {
    expect(await recordPacerReply('999', 'Oui !')).toBeNull();
  });

  it('keeps both answers when two pacers reply at the same time', async () => {
    const documents = new Map<string, string>();
    const yielding = () => new Promise((resolve) => setTimeout(resolve, 0));
    const backend: StoreBackend = {
      async get(path) {
        await yielding();
        return documents.get(path) ?? null;
      },
      async put(path, body) {
        await yielding();
        documents.set(path, body);
      },
      async list(prefix) {
        await yielding();
        return [...documents.keys()].filter((path) => path.startsWith(prefix));
      },
    };
    setStoreBackendForTests(backend);

    try {
      await savePacerRequests('plan-race', {
        date: '2026-12-05',
        station: 'Paris Gare de Lyon',
        requests: {
          A: { pacer: 'Alice', group: 'discovery', answer: 'pending' },
          B: { pacer: 'Bruno', group: 'fast', answer: 'pending' },
        },
      });

      await Promise.all([
        recordPacerReply('A', 'oui'),
        recordPacerReply('B', 'non'),
      ]);

      const stored = await getPacerRequests('plan-race');
      expect(stored?.requests.A.answer).toBe('yes');
      expect(stored?.requests.B.answer).toBe('no');
    } finally {
      setStoreBackendForTests(null);
    }
  });
});
