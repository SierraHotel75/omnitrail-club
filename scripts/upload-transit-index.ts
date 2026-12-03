// Upload the generated GTFS index to Vercel Blob so serverless deployments can
// read it without a local data/ directory.
//
//   vercel env pull .env.local   # or export BLOB_READ_WRITE_TOKEN
//   node --experimental-strip-types scripts/upload-transit-index.ts
//
// The path must match TRANSIT_INDEX_BLOB_PATH in lib/club/store.ts.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { put } from '@vercel/blob';
import { TRANSIT_INDEX_BLOB_PATH } from '../lib/club/store';

const sourcePath = resolve(process.env.TRANSIT_INDEX_PATH || 'data/transit-index.json');
const token = process.env.BLOB_READ_WRITE_TOKEN;

if (!token) {
  console.error('BLOB_READ_WRITE_TOKEN is missing: cannot upload the transit index.');
  process.exitCode = 1;
} else {
  const body = readFileSync(sourcePath);
  const result = await put(TRANSIT_INDEX_BLOB_PATH, body, {
    access: 'private',
    token,
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json',
    multipart: true,
  });
  console.log(`Uploaded ${sourcePath} to ${result.pathname} (${body.byteLength} bytes).`);
}
