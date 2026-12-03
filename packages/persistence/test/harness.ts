import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { APP_ROLE, runMigrations, setAppRolePassword } from '../src/index.js';

export function dockerAvailable(): boolean {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Skip reason when Docker is absent locally; undefined when the tests should run.
 * In CI (CI=true) a missing Docker is a failure, never a skip.
 */
export function skipReason(): string | undefined {
  const ci = process.env.CI === 'true' || process.env.CI === '1';
  if (ci || dockerAvailable()) return undefined;
  return 'Docker daemon not available: Testcontainers needs Docker (this skip is disabled in CI)';
}

export interface TestDatabase {
  /** Owner (superuser) pool: migrations, fixtures and checks. RLS does not apply to it. */
  pool: pg.Pool;
  /** Opens a transaction on a dedicated client; call `rollback` to discard everything. */
  begin(): Promise<{ client: pg.PoolClient; rollback(): Promise<void> }>;
  /** A new pool logged in as `kizuna_app` (RLS applies). `stop()` ends any still open. */
  createAppPool(options?: { max?: number }): pg.Pool;
  stop(): Promise<void>;
}

/** Starts an isolated Postgres, applies migrations, and returns handles to it. */
export async function startTestDatabase(): Promise<TestDatabase> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    'postgres:16-alpine',
  ).start();
  const pool = new pg.Pool({ connectionString: container.getConnectionUri() });
  await runMigrations(pool);
  // The password comes from config in a deploy; here it is random per container.
  const appPassword = randomBytes(18).toString('base64url');
  await setAppRolePassword(pool, appPassword);
  const appUri = new URL(container.getConnectionUri());
  appUri.username = APP_ROLE;
  appUri.password = appPassword;
  const appPools: pg.Pool[] = [];
  return {
    pool,
    async begin() {
      const client = await pool.connect();
      await client.query('BEGIN');
      return {
        client,
        async rollback() {
          try {
            await client.query('ROLLBACK');
          } finally {
            client.release();
          }
        },
      };
    },
    createAppPool(options = {}) {
      const app = new pg.Pool({ connectionString: appUri.toString(), max: options.max ?? 10 });
      appPools.push(app);
      return app;
    },
    async stop() {
      await Promise.all(appPools.filter((p) => !p.ended).map((p) => p.end()));
      await pool.end();
      await container.stop();
    },
  };
}
