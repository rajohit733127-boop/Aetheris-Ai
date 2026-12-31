import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const TRANSIENT_PG_CODES = new Set([
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
  '40001', // serialization_failure
  '40P01', // deadlock_detected
  '53300', // too_many_connections
]);

function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string; cause?: unknown };
  if (e.code && TRANSIENT_PG_CODES.has(e.code)) return true;
  if (
    typeof e.message === 'string' &&
    /(ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|Connection terminated|socket hang up|timeout exceeded)/i.test(
      e.message,
    )
  ) {
    return true;
  }
  if (e.cause && e.cause !== err) {
    return isTransientDbError(e.cause);
  }
  return false;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 15,
      min: 0,
      idleTimeoutMillis: 15_000,
      connectionTimeoutMillis: 15_000,
      allowExitOnIdle: true,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      statement_timeout: 20_000,
      query_timeout: 20_000,
    });

    global._postgresPool.on('error', (err) => {
      // Cloud SQL scale-to-zero and network proxies routinely close idle sockets;
      // pg.Pool automatically evicts the dead client and reconnects on the next query.
      if (isTransientDbError(err)) {
        return;
      }
      console.error('Unexpected error on idle SQL pool client:', err.message);
    });
  }
  return global._postgresPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema });

/**
 * Runs a PostgreSQL operation with automatic short exponential backoff retry
 * on transient network resets, deadlocks, or Cloud SQL scale-to-zero wakeups.
 */
export async function withDbRetry<T>(
  operation: () => Promise<T>,
  label: string,
  maxAttempts = 3,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts && isTransientDbError(err)) {
        const delayMs = 120 * Math.pow(2, attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
  console.error(`DB retry exhausted [${label}]:`, lastError);
  throw lastError;
}

/**
 * Lightweight PostgreSQL connectivity + latency probe.
 */
export async function checkDbHealth(): Promise<{ ok: boolean; latencyMs: number }> {
  const start = Date.now();
  try {
    await withDbRetry(() => pool.query('SELECT 1'), 'healthCheck', 2);
    return { ok: true, latencyMs: Date.now() - start };
  } catch {
    return { ok: false, latencyMs: Date.now() - start };
  }
}
