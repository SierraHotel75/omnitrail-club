import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { realTransitDeps } from '../../lib/club/deps';
import { buildTransitIndex } from '../../lib/club/gtfs-index';
import { checkJourney, findStations, type TransitIndex } from '../../lib/club/transit';
import { ClubError } from '../../lib/club/types';

const gtfsDir = fileURLToPath(new URL('../fixtures/gtfs-mini', import.meta.url));

let index: TransitIndex;

beforeAll(async () => {
  index = await buildTransitIndex(gtfsDir, ['Paris Gare du Nord']);
});

describe('findStations', () => {
  it('finds a station without accents or case', () => {
    const stations = findStations('chateau', index);

    expect(stations[0]).toMatchObject({ id: 'IDFM:71411', name: 'Château de Chantilly' });
  });

  it('ignores hyphens and punctuation', () => {
    // GTFS writes 'Fontainebleau - Avon'; people type 'Fontainebleau-Avon'.
    expect(findStations('chateau-de-chantilly', index)[0]?.id).toBe('IDFM:71411');
  });

  it('returns the exact name first', () => {
    const stations = findStations('gare de lyon', index);

    expect(stations[0].id).toBe('IDFM:71413');
  });

  it('returns at most five candidates', () => {
    expect(findStations('gare', index)).toHaveLength(5);
  });
});

describe('checkJourney', () => {
  it('reports ok with the latest train arriving on time', () => {
    const check = checkJourney({
      toId: 'IDFM:71411',
      arriveBy: '2026-12-13T09:30',
      index,
    });

    expect(check.status).toBe('ok');
    expect(check.departure).toBe('2026-12-13T09:00');
    expect(check.arrival).toBe('2026-12-13T09:25');
    expect(check.disruptions).toEqual([]);
  });

  it('reports no_journey when no train runs that day', () => {
    const check = checkJourney({
      toId: 'IDFM:71413',
      arriveBy: '2026-12-07T09:30',
      index,
    });

    expect(check.status).toBe('no_journey');
    expect(check.disruptions).toEqual([]);
  });

  it('reports disrupted when there are fewer than half the usual trains', () => {
    const check = checkJourney({
      toId: 'IDFM:71412',
      arriveBy: '2026-12-06T09:30',
      index,
    });

    expect(check.status).toBe('disrupted');
    expect(check.disruptions).toEqual([
      'Travaux probables : 1 train(s) au lieu de 4 habituellement entre 6 h 30 et 9 h 30.',
    ]);
  });

  it('throws TRANSIT_WINDOW outside the published dates', () => {
    const error = (() => {
      try {
        checkJourney({ toId: 'IDFM:71411', arriveBy: '2027-01-10T09:30', index });
        return undefined;
      } catch (caught) {
        return caught;
      }
    })();

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('TRANSIT_WINDOW');
    expect((error as ClubError).message).toContain('pas encore publiés');
  });
});

describe('realTransitDeps', () => {
  const previous = process.env.TRANSIT_INDEX_PATH;

  afterAll(() => {
    if (previous === undefined) delete process.env.TRANSIT_INDEX_PATH;
    else process.env.TRANSIT_INDEX_PATH = previous;
  });

  it('fails at call time with a French error when the index is missing', async () => {
    const missing = fileURLToPath(new URL('../fixtures/missing-transit-index.json', import.meta.url));
    expect(existsSync(missing)).toBe(false);
    process.env.TRANSIT_INDEX_PATH = missing;

    const error = await realTransitDeps()
      .findStations('Chantilly')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('TRANSIT_INDEX_MISSING');
    expect((error as ClubError).message).toMatch(/index/i);
  });
});
