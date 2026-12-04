import { loadReleaseIndex, type ReleaseIndex } from '@kizuna/content';
import { systemClock } from '@kizuna/kernel';
import { routes } from '@kizuna/contracts';
import { buildApp, assertRoutesMatchTable } from './app.js';
import { createAuth, selectMailer } from './auth/index.js';
import { ConfigError, parseConfig } from './config.js';
import { createCryptoIdGenerator } from './ids.js';
import { createLogger } from './logger.js';
import { createAuthPool, createPool } from './db.js';

async function main(): Promise<void> {
  // The only place (with worker.ts) that reads the environment.
  const config = parseConfig(process.env);
  const logger = createLogger(config);
  const pool = createPool(config, logger);
  // kizuna_auth (W06-1 Q2a); outside production it may fall back to DATABASE_URL.
  const authPool = createAuthPool(config, logger);
  const newId = createCryptoIdGenerator(systemClock);
  const mailer = selectMailer(config);
  const auth = createAuth({
    pool: authPool,
    config,
    clock: systemClock,
    newId,
    mailer,
    logger,
  });
  const loaded: { index?: ReleaseIndex } = {};
  const { app, registered } = buildApp({
    config,
    clock: systemClock,
    newId,
    logger,
    pool,
    auth,
    // Memory mailer only (development and test): lets e2e tests read the magic link.
    ...(mailer.outbox ? { devMailbox: () => mailer.outbox ?? [] } : {}),
    content: () => loaded.index,
  });
  assertRoutesMatchTable(registered, routes);

  const stop = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'shutting down');
    await app.close();
    await pool.end();
    await authPool.end();
    process.exit(0);
  };
  process.once('SIGTERM', () => void stop('SIGTERM'));
  process.once('SIGINT', () => void stop('SIGINT'));

  await app.listen({ port: config.PORT, host: config.HOST });
  // Loaded once per process (W05-5 Q2 a); /ready answers 503 until then. A release switch is a restart.
  const index = await loadReleaseIndex(pool);
  loaded.index = index;
  logger.info({ semver: index.semver, counts: index.counts }, 'content release loaded');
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
