import { createReadStream, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { StationCandidate, TransitIndex } from './transit';

const KEPT_ROUTE_TYPES = new Set(['0', '1', '2']); // tram, metro, rail (RER/Transilien)
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

type CsvHandler = (row: string[], columns: Map<string, number>) => void;

// Minimal CSV splitter that handles double-quoted fields (no newlines inside quotes).
export function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let value = '';
  let quoted = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        value += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        value += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      values.push(value);
      value = '';
    } else {
      value += char;
    }
  }

  values.push(value);
  return values;
}

function column(columns: Map<string, number>, name: string): number {
  return columns.get(name) ?? -1;
}

// Reads a CSV file line by line; the header callback resolves column indexes once.
async function streamCsv(
  path: string,
  onHeader: (columns: Map<string, number>) => CsvHandler,
): Promise<void> {
  const input = createInterface({
    input: createReadStream(path, 'utf8'),
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  let handler: CsvHandler | undefined;
  let columns = new Map<string, number>();

  for await (const line of input) {
    if (line.length === 0) continue;
    const values = parseCsvLine(line);
    if (!handler) {
      columns = new Map(
        values.map((name, index) => [name.replace(/^\uFEFF/, ''), index]),
      );
      handler = onHeader(columns);
      continue;
    }
    handler(values, columns);
  }
}

function readCsvRows(path: string): Record<string, string>[] {
  const lines = readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.length > 0);
  if (lines.length === 0) return [];

  const header = parseCsvLine(lines[0]).map((name) => name.replace(/^\uFEFF/, ''));
  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    const row: Record<string, string> = {};
    header.forEach((name, index) => {
      row[name] = values[index] ?? '';
    });
    return row;
  });
}

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

// Stop areas whose name contains the origin name (accent/case-insensitive).
export function matchOriginIds(stations: StationCandidate[], originName: string): string[] {
  const needle = normalize(originName);
  if (!needle) return [];
  return stations
    .filter((station) => normalize(station.name).includes(needle))
    .map((station) => station.id);
}

function formatDateKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
}

function buildServices(
  calendar: Record<string, string>[],
  exceptions: Record<string, string>[],
  allowed: Set<string>,
): Record<string, string[]> {
  const active = new Map<string, Set<string>>();
  const add = (serviceId: string, date: string) => {
    if (!allowed.has(serviceId)) return;
    const dates = active.get(serviceId) ?? new Set<string>();
    dates.add(date);
    active.set(serviceId, dates);
  };

  for (const row of calendar) {
    if (!allowed.has(row.service_id)) continue;
    const year = Number(row.start_date.slice(0, 4));
    const month = Number(row.start_date.slice(4, 6));
    const day = Number(row.start_date.slice(6, 8));
    const cursor = new Date(Date.UTC(year, month - 1, day));
    const endYear = Number(row.end_date.slice(0, 4));
    const endMonth = Number(row.end_date.slice(4, 6));
    const endDay = Number(row.end_date.slice(6, 8));
    const end = Date.UTC(endYear, endMonth - 1, endDay);

    while (cursor.getTime() <= end) {
      if (row[WEEKDAYS[cursor.getUTCDay()]] === '1') add(row.service_id, formatDateKey(cursor));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }

  for (const row of exceptions) {
    if (!allowed.has(row.service_id)) continue;
    if (row.exception_type === '1') add(row.service_id, row.date);
    else if (row.exception_type === '2') active.get(row.service_id)?.delete(row.date);
  }

  const services: Record<string, string[]> = {};
  for (const [serviceId, dates] of active) {
    if (dates.size > 0) services[serviceId] = [...dates].sort();
  }
  return services;
}

function dateRangeOf(services: Record<string, string[]>): { from: string; to: string } {
  let from = '';
  let to = '';
  for (const dates of Object.values(services)) {
    for (const date of dates) {
      if (!from || date < from) from = date;
      if (!to || date > to) to = date;
    }
  }
  return { from, to };
}

function toHoursMinutes(value: string): string | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match || Number(match[1]) >= 24) return null;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

// Streams a GTFS feed directory into the compact index used by the agent.
export async function buildTransitIndex(
  gtfsDir: string,
  originNames: string[],
): Promise<TransitIndex> {
  const stopRows = readCsvRows(join(gtfsDir, 'stops.txt'));
  const stopAreas: StationCandidate[] = [];
  const parentOf = new Map<string, string>();

  for (const row of stopRows) {
    if (row.parent_station) parentOf.set(row.stop_id, row.parent_station);
    if (row.location_type !== '1' || !row.stop_name) continue;
    stopAreas.push({
      id: row.stop_id,
      name: row.stop_name,
      lat: Number(row.stop_lat),
      lon: Number(row.stop_lon),
    });
  }

  const allowedRoutes = new Set<string>();
  for (const row of readCsvRows(join(gtfsDir, 'routes.txt'))) {
    if (KEPT_ROUTE_TYPES.has(row.route_type)) allowedRoutes.add(row.route_id);
  }

  const tripService = new Map<string, string>();
  const serviceIds = new Set<string>();
  await streamCsv(join(gtfsDir, 'trips.txt'), (columns) => {
    const routeIndex = column(columns, 'route_id');
    const serviceIndex = column(columns, 'service_id');
    const tripIndex = column(columns, 'trip_id');
    return (row) => {
      if (!allowedRoutes.has(row[routeIndex])) return;
      const tripId = row[tripIndex];
      const serviceId = row[serviceIndex];
      if (!tripId || !serviceId) return;
      tripService.set(tripId, serviceId);
      serviceIds.add(serviceId);
    };
  });

  const services = buildServices(
    readCsvRows(join(gtfsDir, 'calendar.txt')),
    readCsvRows(join(gtfsDir, 'calendar_dates.txt')),
    serviceIds,
  );

  const stopTimesByTrip = new Map<string, string[]>();
  await streamCsv(join(gtfsDir, 'stop_times.txt'), (columns) => {
    const tripIndex = column(columns, 'trip_id');
    const arrivalIndex = column(columns, 'arrival_time');
    const departureIndex = column(columns, 'departure_time');
    const stopIndex = column(columns, 'stop_id');
    const sequenceIndex = column(columns, 'stop_sequence');
    return (row) => {
      const tripId = row[tripIndex];
      if (!tripId || !tripService.has(tripId)) return;
      const stopId = row[stopIndex];
      const sequence = row[sequenceIndex];
      if (!stopId || !sequence) return;
      const value = `${sequence}|${stopId}|${row[arrivalIndex]}|${row[departureIndex]}`;
      const rows = stopTimesByTrip.get(tripId);
      if (rows) rows.push(value);
      else stopTimesByTrip.set(tripId, [value]);
    };
  });

  const stationById = new Map(stopAreas.map((station) => [station.id, station]));
  const originIds = new Set<string>();
  for (const originName of originNames) {
    for (const id of matchOriginIds(stopAreas, originName)) originIds.add(id);
  }
  if (originIds.size === 0) {
    throw new Error(`Aucune gare de départ trouvée pour : ${originNames.join(', ')}.`);
  }

  const servedAreas = new Set<string>();
  const arrivals: Record<string, [string, string, string, string][]> = {};
  const trips: Record<string, [string, string][]> = {};
  const departures: Record<string, [string, string, string][]> = {};
  // Short trip keys keep the 4th arrivals field cheap in the JSON index.
  let tripKeyCounter = 0;

  for (const [tripId, rawStops] of stopTimesByTrip) {
    const serviceId = tripService.get(tripId);
    if (!serviceId) continue;

    const stops = rawStops
      .map((raw) => {
        const [sequence, stopId, arrival, departure] = raw.split('|');
        return {
          sequence: Number(sequence),
          area: parentOf.get(stopId) ?? stopId,
          arrival,
          departure,
        };
      })
      .sort((a, b) => a.sequence - b.sequence);

    for (const stop of stops) servedAreas.add(stop.area);

    const firstOrigin = stops.findIndex((stop) => originIds.has(stop.area));
    let tripKey: string | null = null;

    for (let i = 0; i < stops.length; i += 1) {
      if (!originIds.has(stops[i].area)) continue;
      const departure = toHoursMinutes(stops[i].departure || stops[i].arrival);
      if (!departure) continue;

      for (let j = i + 1; j < stops.length; j += 1) {
        const destination = stops[j].area;
        if (!stationById.has(destination)) continue;
        const arrival = toHoursMinutes(stops[j].arrival || stops[j].departure);
        if (!arrival) continue;
        tripKey ??= (tripKeyCounter++).toString(36);
        (arrivals[destination] ??= []).push([serviceId, departure, arrival, tripKey]);
      }
    }

    // Boarding sequence of the chosen train, from the origin onward.
    if (tripKey !== null && firstOrigin >= 0) {
      trips[tripKey] = stops
        .slice(firstOrigin)
        .map((stop): [string, string] | null => {
          const time = toHoursMinutes(stop.departure || stop.arrival);
          return time ? [stop.area, time] : null;
        })
        .filter((stop): stop is [string, string] => stop !== null);
    }

    // Direct trains back to an origin, indexed from their departure station.
    for (let i = 0; i < stops.length; i += 1) {
      if (originIds.has(stops[i].area) || !stationById.has(stops[i].area)) continue;
      const departure = toHoursMinutes(stops[i].departure || stops[i].arrival);
      if (!departure) continue;

      for (let j = i + 1; j < stops.length; j += 1) {
        if (!originIds.has(stops[j].area)) continue;
        const arrival = toHoursMinutes(stops[j].arrival || stops[j].departure);
        if (!arrival) continue;
        (departures[stops[i].area] ??= []).push([serviceId, departure, arrival]);
      }
    }

    stopTimesByTrip.delete(tripId);
  }

  for (const stationId of Object.keys(arrivals)) {
    const seen = new Set<string>();
    arrivals[stationId] = arrivals[stationId]
      .filter((entry) => {
        // Keep the existing deduplication: same service, departure and arrival.
        const key = entry.slice(0, 3).join('|');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => a[2].localeCompare(b[2]) || a[1].localeCompare(b[1]));
  }

  for (const stationId of Object.keys(departures)) {
    const seen = new Set<string>();
    departures[stationId] = departures[stationId]
      .filter((entry) => {
        const key = entry.join('|');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]));
  }

  const stations = stopAreas.filter(
    (station) =>
      servedAreas.has(station.id) && Number.isFinite(station.lat) && Number.isFinite(station.lon),
  );

  return {
    generatedAt: new Date().toISOString(),
    origins: [...originIds],
    dateRange: dateRangeOf(services),
    stations,
    services,
    arrivals,
    trips,
    departures,
  };
}
