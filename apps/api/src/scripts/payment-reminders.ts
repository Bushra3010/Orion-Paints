/** Daily payment-reminder sweep (VPS cron; the Cloudflare Worker runs it from its Cron Trigger). */
import { pool } from '../db.js';
import { runReminderSweep } from '../services/reminders.js';

const out = await runReminderSweep();
console.log(`${new Date().toISOString()} payment reminders: ${JSON.stringify(out)}`);
await pool.end();
