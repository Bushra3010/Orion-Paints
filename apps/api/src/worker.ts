/**
 * Cloudflare Workers entry for the Orion API (the Node entry is server.ts).
 *  - Express runs unchanged through Cloudflare's Node HTTP bridge (`cloudflare:node`).
 *  - PostgreSQL (Supabase) is reached through Hyperdrive; each request gets its own small pool.
 *  - Uploads (policy PDFs, KYC documents, Life Store photos) go to the R2 bucket bound as UPLOADS, or to the
 *    stored_files table when no bucket is bound (Cloudflare free plan).
 *  - The daily Cron Trigger runs the Suraksha Kawach expiry / auto-renew sweep.
 * Secrets (JWT_SECRET, QR_HMAC_SECRET, OTP_SECRET) are set with `wrangler secret put`; see deploy/cloudflare/README.md.
 */
import { handleAsNodeRequest } from 'cloudflare:node';
import pg from 'pg';
import { createApp } from './app.js';
import { runWithPool } from './db.js';
import { databaseStore, useBlobStore } from './lib/storage.js';
import { autoPostCreditNotes } from './services/creditNotes.js';
import { kawachSweep } from './services/kawach.js';
import { runReminderSweep } from './services/reminders.js';

interface R2ObjectBody { arrayBuffer(): Promise<ArrayBuffer> }
interface R2Bucket {
  put(key: string, value: ArrayBuffer | Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(key: string): Promise<void>;
}
interface Env {
  HYPERDRIVE: { connectionString: string };
  /** Optional: with no R2 bucket bound (free plan), uploads are stored in PostgreSQL instead. */
  UPLOADS?: R2Bucket;
}
interface Ctx { waitUntil(p: Promise<unknown>): void }

const PORT = 8787;
let env: Env | null = null;
const newPool = () => new pg.Pool({ connectionString: env!.HYPERDRIVE.connectionString, max: 4 });

const app = createApp({ requestPool: newPool });
app.listen(PORT);

function bind(e: Env) {
  if (env) return;
  env = e;
  const r2 = e.UPLOADS;
  if (!r2) {
    useBlobStore(databaseStore());
    return;
  }
  useBlobStore({
    async put(key, data, contentType) {
      await r2.put(key, new Uint8Array(data), { httpMetadata: { contentType } });
    },
    async get(key) {
      const obj = await r2.get(key);
      return obj ? Buffer.from(await obj.arrayBuffer()) : null;
    },
    async delete(key) {
      await r2.delete(key);
    },
  });
}

export default {
  async fetch(request: Request, e: Env): Promise<Response> {
    bind(e);
    return handleAsNodeRequest(PORT, request);
  },
  async scheduled(_controller: unknown, e: Env, ctx: Ctx) {
    bind(e);
    const p = newPool();
    ctx.waitUntil(
      runWithPool(p, async () => {
        const r = await kawachSweep();
        console.log(`Kawach sweep: ${r.expired} expired, ${r.renewed} renewed, ${r.skipped} skipped`);
        // In auto mode, yesterday's Party CNs post to the dealers' ledgers.
        console.log(`Party CNs auto-posted: ${await autoPostCreditNotes()}`);
        // Payment reminders for bills falling due / overdue, and salesman follow-up tasks.
        console.log(`Payment reminders: ${JSON.stringify(await runReminderSweep())}`);
      }).finally(() => p.end()),
    );
  },
};
