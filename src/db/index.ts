import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 15,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 35000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const TRANSIENT_PG_CODES = new Set([
  '08000',
  '08003',
  '08006',
  '57P01',
  '57P02',
  '57P03',
  '53300',
  '40001',
]);

export function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { code?: string; message?: string; cause?: unknown };
  if (anyErr.code && TRANSIENT_PG_CODES.has(anyErr.code)) return true;
  const msg = String(anyErr.message || '').toLowerCase();
  if (
    msg.includes('connection terminated') ||
    msg.includes('connection timeout') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('epipe') ||
    msg.includes('timeout exceeded') ||
    msg.includes('too many clients') ||
    msg.includes('cannot acquire') ||
    msg.includes('database system is starting up')
  ) {
    return true;
  }
  if (anyErr.cause && anyErr.cause !== err) {
    return isTransientDbError(anyErr.cause);
  }
  return false;
}

const pool = createPool();
export const db = drizzle(pool, { schema });
