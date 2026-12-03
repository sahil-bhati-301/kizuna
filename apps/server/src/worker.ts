import { parseConfig, ConfigError } from './config.js';
import { createPool } from './db.js';
import { createLogger } from './logger.js';

/** Worker entrypoint. An empty loop until W05-4 adds pg-boss and the outbox relay. */
async function main(): Promise<void> {
  // The only place (with main.ts) that reads the environment.
  const config = parseConfig(process.env);
  const logger = createLogger(config);
  const pool = createPool(config, logger);
  logger.info('worker started (no jobs registered yet)');

  const tick = setInterval(() => {}, 60_000);
  const stop = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'worker shutting down');
    clearInterval(tick);
    await pool.end();
    process.exit(0);
  };
  process.once('SIGTERM', () => void stop('SIGTERM'));
  process.once('SIGINT', () => void stop('SIGINT'));
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof ConfigError ? error.message : 'Worker start-up failed'}\n`,
  );
  process.exit(1);
});
