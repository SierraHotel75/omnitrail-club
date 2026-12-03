// Live canary: npx tsx scripts/canary.ts
// Loads .env when present; exits 1 as soon as one step fails.
import { existsSync } from 'node:fs';
import { runCanary } from '../lib/club/canary';

if (existsSync('.env')) process.loadEnvFile('.env');

const report = await runCanary();
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
