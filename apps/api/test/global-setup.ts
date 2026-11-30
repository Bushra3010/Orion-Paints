import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { runMigrations } from '../src/scripts/migrate.js';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

/** Each test run gets a throwaway PostgreSQL 16 server with the real migrations applied. */
export default async function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'orion-pg-'));
  const port = await freePort();
  const server = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port, persistent: false, onLog: () => undefined });
  await server.initialise();
  await server.start();
  await server.createDatabase('orion_test');
  const url = `postgres://postgres:postgres@127.0.0.1:${port}/orion_test`;
  await runMigrations(url, () => undefined);
  process.env.DATABASE_URL = url;
  process.env.UPLOAD_DIR = mkdtempSync(path.join(tmpdir(), 'orion-uploads-'));
  process.env.NODE_ENV = 'test';

  return async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
    if (process.env.UPLOAD_DIR?.includes('orion-uploads-')) rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });
  };
}
