import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildTransitIndex } from '../../lib/club/gtfs-index';
import type { TransitIndex } from '../../lib/club/transit';

const gtfsDir = fileURLToPath(new URL('../fixtures/gtfs-mini', import.meta.url));

let index: TransitIndex;

beforeAll(async () => {
  index = await buildTransitIndex(gtfsDir, ['Paris Gare du Nord']);
});

describe('buildTransitIndex', () => {
  it('builds active dates from calendar plus calendar_dates', () => {
    expect(index.services.S_DAILY).toHaveLength(31);
    expect(index.services.S_SUNDAY).toEqual(['20261213', '20261220', '20261227']);
    expect(index.services.S_EXTRA).toEqual(['20261213']);
    expect(index.dateRange).toEqual({ from: '20261201', to: '20261231' });
  });

  it('bakes matched origin stop areas into the index', () => {
    expect(index.origins).toEqual(['IDFM:71410']);
  });

  it('maps child stops to their parent stop area and only records later stops', () => {
    expect(index.arrivals['IDFM:71411']?.length).toBeGreaterThan(0);
    expect(index.arrivals['IDFM:71411'][0].slice(0, 3)).toEqual(['S_DAILY', '07:45', '08:20']);
    expect(index.arrivals['IDFM:mono:2']).toBeUndefined();
    // Le Bourget is only served before the origin on T_REVERSE.
    expect(index.stations.map((station) => station.id)).toContain('IDFM:71419');
    expect(index.arrivals['IDFM:71419']).toBeUndefined();
  });

  it('stores the stops of each origin trip from the origin onward', () => {
    const tripKey = index.arrivals['IDFM:71411'][0][3];

    expect(index.trips[tripKey]).toEqual([
      ['IDFM:71410', '07:45'],
      ['IDFM:71411', '08:20'],
    ]);
    const spare = index.arrivals['IDFM:71418'][0][3];
    expect(index.trips[spare]).toEqual([
      ['IDFM:71410', '10:00'],
      ['IDFM:71414', '10:20'],
      ['IDFM:71416', '10:40'],
      ['IDFM:71417', '11:00'],
      ['IDFM:71418', '11:20'],
    ]);
    // A trip that only reaches the origin has no boarding sequence.
    expect(Object.values(index.trips).every((stops) => stops.length > 1)).toBe(true);
  });

  it('indexes direct return trains from a station to an origin', () => {
    expect(index.departures['IDFM:71411']).toEqual([
      ['S_DAILY', '15:00', '15:35'],
      ['S_SUNDAY', '15:20', '15:55'],
      ['S_DAILY', '15:40', '16:15'],
      ['S_DAILY', '16:20', '16:55'],
      ['S_DAILY', '17:00', '17:35'],
    ]);
    // Le Bourget is served before the origin on T_REVERSE.
    expect(index.departures['IDFM:71419']).toEqual([['S_DAILY', '06:00', '06:30']]);
    // No return train from an origin to itself.
    expect(index.departures['IDFM:71410']).toBeUndefined();
  });

  it('keeps only stop areas served by rail, metro or tram routes', () => {
    expect(index.stations.map((station) => station.id)).toContain('IDFM:71410');
    expect(index.stations.map((station) => station.id)).not.toContain('IDFM:71415');
    expect(index.arrivals['IDFM:71415']).toBeUndefined();
  });

  it('ignores times at or after 24:00', () => {
    expect(index.arrivals['IDFM:71411'].some((entry) => entry[2] === '24:10')).toBe(false);
  });
});
