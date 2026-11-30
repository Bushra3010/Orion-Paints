/**
 * Daily Kawach job: marks lapsed covers expired and files auto-renewals that have enough points.
 * Cron on the VPS (after the 02:00 backup):  30 2 * * *  cd /var/www/orion/apps/api && npm run kawach:sweep
 */
import { pool } from '../db.js';
import { kawachSweep } from '../services/kawach.js';

const result = await kawachSweep();
console.log(`Kawach sweep: ${result.expired} expired, ${result.renewed} auto-renewed, ${result.skipped} could not renew`);
await pool.end();
