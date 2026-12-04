import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';

/** Absolute path of the migrations folder written by drizzle-kit. */
export const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

/** Applies every pending migration to the database behind `pool`. */
export async function runMigrations(pool: Pool): Promise<void> {
  await migrate(drizzle(pool), { migrationsFolder });
}

/** The login role of the API (migration 0006_kernel_roles): no BYPASSRLS, owns nothing. */
export const APP_ROLE = 'kizuna_app';

/**
 * The login role of the event worker (migration 0007_kernel_job_queue, W05-4 Q5a): relay, pg-boss
 * and handlers. No BYPASSRLS, owns nothing; inherits every `kizuna_app` privilege.
 */
export const WORKER_ROLE = 'kizuna_worker';

/**
 * The login role of the Better Auth adapter (migration 0008_identity_schema, W06-1 Q2a, Q5a): DML
 * on identity.session, account and verification, SELECT/INSERT/UPDATE on identity.user, and
 * INSERT only on identity.user_settings (under RLS) and kernel.outbox. No BYPASSRLS, owns nothing.
 */
export const AUTH_ROLE = 'kizuna_auth';

/**
 * Sets the app role's password from config (W05-3 Q2a: never from a migration). Run on the owner
 * connection after `runMigrations`. The password is quoted by the server (`format('%L')`).
 */
export async function setAppRolePassword(pool: Pool, password: string): Promise<void> {
  await setRolePassword(pool, APP_ROLE, password, 'setAppRolePassword');
}

/** Sets the worker role's password from config, as `setAppRolePassword` does for the app role. */
export async function setWorkerRolePassword(pool: Pool, password: string): Promise<void> {
  await setRolePassword(pool, WORKER_ROLE, password, 'setWorkerRolePassword');
}

/** Sets the auth role's password from config, as `setAppRolePassword` does for the app role. */
export async function setAuthRolePassword(pool: Pool, password: string): Promise<void> {
  await setRolePassword(pool, AUTH_ROLE, password, 'setAuthRolePassword');
}

async function setRolePassword(
  pool: Pool,
  role: typeof APP_ROLE | typeof WORKER_ROLE | typeof AUTH_ROLE,
  password: string,
  caller: string,
): Promise<void> {
  if (password.length === 0) throw new Error(`${caller}: empty password`);
  const { rows } = await pool.query<{ sql: string }>('SELECT format($1::text, $2::text) AS sql', [
    `ALTER ROLE ${role} WITH LOGIN PASSWORD %L`,
    password,
  ]);
  await pool.query(rows[0]!.sql);
}

/** Environment variables `db:roles` reads: one password per login role. */
export const ROLE_PASSWORD_ENV = {
  [APP_ROLE]: 'APP_DB_PASSWORD',
  [WORKER_ROLE]: 'WORKER_DB_PASSWORD',
  [AUTH_ROLE]: 'AUTH_DB_PASSWORD',
} as const;

/**
 * Sets the three login-role passwords from `env` on the owner connection (W06-4 Q2a). Every
 * variable is required, so a deploy never leaves a role without a password; the error names the
 * variables, never a value. Idempotent: `ALTER ROLE … PASSWORD` can run on every deploy.
 */
export async function applyRolePasswords(
  pool: Pool,
  env: Record<string, string | undefined>,
): Promise<string[]> {
  const missing = Object.values(ROLE_PASSWORD_ENV).filter((name) => !env[name]);
  if (missing.length > 0) throw new Error(`db:roles: missing ${missing.join(', ')}`);
  await setAppRolePassword(pool, env[ROLE_PASSWORD_ENV[APP_ROLE]]!);
  await setWorkerRolePassword(pool, env[ROLE_PASSWORD_ENV[WORKER_ROLE]]!);
  await setAuthRolePassword(pool, env[ROLE_PASSWORD_ENV[AUTH_ROLE]]!);
  return [APP_ROLE, WORKER_ROLE, AUTH_ROLE];
}
