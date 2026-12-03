import pg from 'pg';
import type { Config } from './config.js';
import type { AppLogger } from './logger.js';

/** The app-role pool (DATABASE_URL logs in as kizuna_app). Short timeouts keep /ready quick. */
export function createPool(
  config: Pick<Config, 'DATABASE_URL'>,
  logger: AppLogger,
  options: { queryTimeoutMs?: number } = {},
): pg.Pool {
  const pool = new pg.Pool({
    connectionString: config.DATABASE_URL,
    connectionTimeoutMillis: 2_000,
    query_timeout: options.queryTimeoutMs ?? 2_000,
    idleTimeoutMillis: 30_000,
  });
  // An idle connection dropping must not crash the process.
  pool.on('error', (err) => logger.warn({ err }, 'idle database client error'));
  return pool;
}
