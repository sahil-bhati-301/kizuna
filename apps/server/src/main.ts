import { systemClock } from '@kizuna/kernel';
import { routes } from '@kizuna/contracts';
import { buildApp, assertRoutesMatchTable } from './app.js';
import { ConfigError, parseConfig } from './config.js';
import { createCryptoIdGenerator } from './ids.js';
import { createLogger } from './logger.js';
import { createPool } from './db.js';

async function main(): Promise<void> {
  // The only place (with worker.ts) that reads the environment.
  const config = parseConfig(process.env);
  const logger = createLogger(config);
  const pool = createPool(config, logger);
  const { app, registered } = buildApp({
    config,
    clock: systemClock,
    newId: createCryptoIdGenerator(systemClock),
    logger,
    pool,
  });
  assertRoutesMatchTable(registered, routes);

  const stop = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'shutting down');
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.once('SIGTERM', () => void stop('SIGTERM'));
  process.once('SIGINT', () => void stop('SIGINT'));

  await app.listen({ port: config.PORT, host: config.HOST });
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    process.stderr.write(`${error.message}\n`);
  } else {
    process.stderr.write(
      `Start-up failed: ${error instanceof Error ? error.message : 'unknown'}\n`,
    );
  }
  process.exit(1);
});
