import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { config } from './config.js';

// NUMERIC -> number (all money columns are <= NUMERIC(14,2), safe in a double), DATE -> 'YYYY-MM-DD'.
pg.types.setTypeParser(1700, (v) => parseFloat(v));
pg.types.setTypeParser(1082, (v) => v);

/**
 * On a normal Node server (local dev, tests, a VPS) one long-lived pool serves every request.
 * On Cloudflare Workers a socket may only be used by the request that opened it, so the Worker entry
 * gives each request its own small pool (Hyperdrive does the real pooling) via runWithPool().
 */
const scope = new AsyncLocalStorage<pg.Pool>();
let shared: pg.Pool | null = null;

function current(): pg.Pool {
  const scoped = scope.getStore();
  if (scoped) return scoped;
  shared ??= new pg.Pool({ connectionString: config.databaseUrl, max: 20 });
  return shared;
}

export function runWithPool<T>(p: pg.Pool, fn: () => T): T {
  return scope.run(p, fn);
}

/** Same API as pg.Pool; every call goes to the pool for the current request (or the shared one). */
export const pool = new Proxy({} as pg.Pool, {
  get(_target, key) {
    const p = current();
    const value = Reflect.get(p, key, p);
    return typeof value === 'function' ? value.bind(p) : value;
  },
});

export type Queryable = Pick<pg.PoolClient, 'query'>;

export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
