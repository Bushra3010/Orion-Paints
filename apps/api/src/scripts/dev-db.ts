/**
 * Local development database: a real PostgreSQL 16 server run from node_modules (no Docker or
 * Homebrew needed). Data lives in apps/api/.pgdata. Production uses the VPS's own PostgreSQL.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import { config } from '../config.js';

const url = new URL(config.databaseUrl);
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.pgdata');
const fresh = !existsSync(path.join(dir, 'PG_VERSION'));

const server = new EmbeddedPostgres({
  databaseDir: dir,
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  port: Number(url.port || 5432),
  persistent: true,
  onLog: () => undefined,
});

if (fresh) await server.initialise();
await server.start();
if (fresh) await server.createDatabase(url.pathname.slice(1));
console.log(`PostgreSQL 16 running on 127.0.0.1:${url.port} (data: ${dir}). Ctrl+C to stop.`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await server.stop();
    process.exit(0);
  });
}
