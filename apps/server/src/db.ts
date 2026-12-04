import pg from 'pg';
import type { Config, WorkerConfig } from './config.js';
import type { AppLogger } from './logger.js';

/** The app-role pool (DATABASE_URL logs in as kizuna_app). Short timeouts keep /ready quick. */
export function createPool(
  config: Pick<Config, 'DATABASE_URL'>,
  logger: AppLogger,
  options: { queryTimeoutMs?: number } = {},
): pg.Pool {
  return openPool(config.DATABASE_URL, logger, options.queryTimeoutMs ?? 2_000);
}

/**
 * The auth pool (W06-1 Q2a): AUTH_DATABASE_URL logs in as kizuna_auth, used only by Better Auth.
 * Config requires it in production; elsewhere DATABASE_URL stands in.
 */
export function createAuthPool(
  config: Pick<Config, 'DATABASE_URL' | 'AUTH_DATABASE_URL'>,
  logger: AppLogger,
): pg.Pool {
  return openPool(config.AUTH_DATABASE_URL ?? config.DATABASE_URL, logger, 5_000);
}

/**
 * The worker pool (WORKER_DATABASE_URL logs in as kizuna_worker, W05-4 Q5a). Handler
 * transactions may run longer than an API query: 30 s query timeout.
 */
export function createWorkerPool(
  config: Pick<WorkerConfig, 'WORKER_DATABASE_URL'>,
  logger: AppLogger,
): pg.Pool {
  return openPool(config.WORKER_DATABASE_URL, logger, 30_000);
}

function openPool(connectionString: string, logger: AppLogger, queryTimeoutMs: number): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 2_000,
    query_timeout: queryTimeoutMs,
    idleTimeoutMillis: 30_000,
  });
  // An idle connection dropping must not crash the process.
  pool.on('error', (err) => logger.warn({ err }, 'idle database client error'));
  return pool;
}
