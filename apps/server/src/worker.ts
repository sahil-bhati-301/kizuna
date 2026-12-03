import type { EventHandler } from '@kizuna/kernel/db';
import { startEventWorker } from './compose.js';
import { ConfigError, parseConfig, parseMigrateConfig } from './config.js';
import { createPool } from './db.js';
import { installJobQueue } from './job-queue.js';
import { createLogger, toKernelLogger } from './logger.js';

/**
 * Event handlers the worker runs. Empty until the first real events (W06 onwards); each module
 * adds its `defineHandler(...)` entries here.
 */
const handlers: readonly EventHandler[] = [];

/**
 * `worker.js --migrate-jobs`: installs or migrates the pgboss schema as the owner (DATABASE_URL is
 * the owner's connection in this step), then exits. Run after `pnpm db:migrate` (W05-4 Q4a).
 */
async function migrateJobs(): Promise<void> {
  const config = parseMigrateConfig(process.env);
  await installJobQueue(config.DATABASE_URL);
  process.stdout.write('pg-boss schema installed and up to date\n');
}

/** Worker entrypoint: the outbox relay and the pg-boss event handlers, as `kizuna_app`. */
async function main(): Promise<void> {
  // The only place (with main.ts) that reads the environment.
  const config = parseConfig(process.env);
  const logger = createLogger(config);
  // Handler transactions may run longer than an API query.
  const pool = createPool(config, logger, { queryTimeoutMs: 30_000 });
  const worker = await startEventWorker({
    pool,
    connectionString: config.DATABASE_URL,
    logger: toKernelLogger(logger),
    handlers,
  });
  logger.info({ handlers: handlers.length }, 'worker started');

  const stop = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'worker shutting down');
    await worker.stop();
    await pool.end();
    process.exit(0);
  };
  process.once('SIGTERM', () => void stop('SIGTERM'));
  process.once('SIGINT', () => void stop('SIGINT'));
}

const migrating = process.argv.includes('--migrate-jobs');
(migrating ? migrateJobs() : main()).catch((error: unknown) => {
  const what = migrating ? 'Job queue migration failed' : 'Worker start-up failed';
  process.stderr.write(
    `${error instanceof ConfigError ? error.message : `${what}: ${error instanceof Error ? error.message : 'unknown'}`}\n`,
  );
  process.exit(1);
});
