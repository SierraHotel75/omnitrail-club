import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { realTransitDeps } from '../../lib/club/deps';
import { buildTransitIndex } from '../../lib/club/gtfs-index';
import {
  checkJourney,
  findStations,
  returnTrains,
  type TransitIndex,
} from '../../lib/club/transit';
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
    expect(check.boardings).toEqual([]);
  });

  it('lists the origin then the intermediate stops before the destination', () => {
    const check = checkJourney({
      toId: 'IDFM:71418',
      arriveBy: '2026-12-13T11:30',
      index,
    });

    expect(check.status).toBe('ok');
    expect(check.departure).toBe('2026-12-13T10:00');
    expect(check.arrival).toBe('2026-12-13T11:20');
    expect(check.boardings).toEqual([
      { stationName: 'Paris Gare du Nord', departure: '10:00' },
      { stationName: 'Gare A', departure: '10:20' },
      { stationName: 'Gare C', departure: '10:40' },
      { stationName: 'Gare D', departure: '11:00' },
    ]);
  });

  it('lists only the origin when the destination is the next stop', () => {
    const check = checkJourney({
      toId: 'IDFM:71411',
      arriveBy: '2026-12-13T09:30',
      index,
    });

    expect(check.boardings).toEqual([{ stationName: 'Paris Gare du Nord', departure: '09:00' }]);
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

describe('returnTrains', () => {
  it('returns the next direct trains after the requested time', () => {
    const trains = returnTrains({
      fromId: 'IDFM:71411',
      after: '2026-12-14T15:05',
      index,
    });

    expect(trains).toEqual([
      { departure: '2026-12-14T15:40', arrival: '2026-12-14T16:15' },
      { departure: '2026-12-14T16:20', arrival: '2026-12-14T16:55' },
      { departure: '2026-12-14T17:00', arrival: '2026-12-14T17:35' },
    ]);
  });

  it('only keeps trains whose service is active on that date', () => {
    // 2026-12-14 is a Monday: the S_SUNDAY 15:20 train must not run.
    const monday = returnTrains({
      fromId: 'IDFM:71411',
      after: '2026-12-14T15:05',
      index,
      limit: 10,
    });
    expect(monday.map((train) => train.departure)).not.toContain('2026-12-14T15:20');

    const sunday = returnTrains({
      fromId: 'IDFM:71411',
      after: '2026-12-13T15:05',
      index,
      limit: 10,
    });
    expect(sunday.map((train) => train.departure)).toContain('2026-12-13T15:20');
  });

  it('lists each departure once when the index repeats it per arrival stop', () => {
    // The index stores one entry per (service, departure, arrival): the same
    // return departure is repeated once per arrival stop back in Paris.
    const duplicated: TransitIndex = {
      ...index,
      departures: {
        ...index.departures,
        'IDFM:71411': [
          ['S_DAILY', '12:17', '13:05'],
          ['S_DAILY', '12:17', '13:09'],
          ['S_DAILY', '12:17', '13:14'],
          ['S_DAILY', '13:17', '14:05'],
        ],
      },
    };

    const trains = returnTrains({
      fromId: 'IDFM:71411',
      after: '2026-12-14T12:00',
      index: duplicated,
      limit: 2,
    });

    expect(trains).toEqual([
      { departure: '2026-12-14T12:17', arrival: '2026-12-14T13:05' },
      { departure: '2026-12-14T13:17', arrival: '2026-12-14T14:05' },
    ]);
  });

  it('honours the limit', () => {
    const trains = returnTrains({
      fromId: 'IDFM:71411',
      after: '2026-12-14T15:05',
      index,
      limit: 2,
    });

    expect(trains.map((train) => train.departure)).toEqual([
      '2026-12-14T15:40',
      '2026-12-14T16:20',
    ]);
  });

  it('returns nothing from a station with no direct train back', () => {
    expect(
      returnTrains({ fromId: 'IDFM:71418', after: '2026-12-14T15:05', index }),
    ).toEqual([]);
  });

  it('throws TRANSIT_WINDOW outside the published dates', () => {
    const error = (() => {
      try {
        returnTrains({ fromId: 'IDFM:71411', after: '2027-01-10T15:05', index });
        return undefined;
      } catch (caught) {
        return caught;
      }
    })();

    expect(error).toBeInstanceOf(ClubError);
    expect((error as ClubError).code).toBe('TRANSIT_WINDOW');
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
