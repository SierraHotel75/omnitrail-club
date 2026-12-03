// Build the compact IDFM GTFS transit index used by the club agent.
//
// 1. Download and unzip the open-data feed (no API key, ~150 MB), in PowerShell:
//    Invoke-WebRequest "https://eu.ftp.opendatasoft.com/stif/GTFS/IDFM-gtfs.zip" -OutFile "$env:TEMP\IDFM-gtfs.zip"
//    Expand-Archive "$env:TEMP\IDFM-gtfs.zip" -DestinationPath "$env:TEMP\gtfs-idfm" -Force
// 2. Build the index:
//    node --experimental-strip-types scripts/build-transit-index.ts "$env:TEMP\gtfs-idfm" "Gare du Nord,Saint-Lazare,Gare de Lyon,Châtelet"
//
// Output defaults to data/transit-index.json (override with TRANSIT_INDEX_PATH).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildTransitIndex, matchOriginIds } from '../lib/club/gtfs-index.ts';

const [gtfsDir, originsArg] = process.argv.slice(2);
if (!gtfsDir || !originsArg) {
  console.error(
    'Usage: node --experimental-strip-types scripts/build-transit-index.ts <gtfsDir> "<origin1>,<origin2>"',
  );
  process.exit(1);
}

const originNames = originsArg
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);
const outPath = resolve(process.env.TRANSIT_INDEX_PATH || 'data/transit-index.json');
const started = performance.now();

const index = await buildTransitIndex(gtfsDir, originNames);

const json = JSON.stringify(index);
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, json);

const seconds = ((performance.now() - started) / 1000).toFixed(1);
const megabytes = (Buffer.byteLength(json) / 1_000_000).toFixed(2);

console.log(`Index écrit dans ${outPath} (${megabytes} Mo) en ${seconds} s.`);
console.log(
  `Dates : ${index.dateRange.from}..${index.dateRange.to} — ${index.stations.length} gares.`,
);
for (const name of originNames) {
  const ids = matchOriginIds(index.stations, name);
  console.log(`  ${name} → ${ids.length > 0 ? ids.join(', ') : 'aucune gare'}`);
}
