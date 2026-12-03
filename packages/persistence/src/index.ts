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

/** The login role of the API and worker (migration 0006_kernel_roles): no BYPASSRLS, owns nothing. */
export const APP_ROLE = 'kizuna_app';

/**
 * Sets the app role's password from config (W05-3 Q2a: never from a migration). Run on the owner
 * connection after `runMigrations`. The password is quoted by the server (`format('%L')`).
 */
export async function setAppRolePassword(pool: Pool, password: string): Promise<void> {
  if (password.length === 0) throw new Error('setAppRolePassword: empty password');
  const { rows } = await pool.query<{ sql: string }>('SELECT format($1::text, $2::text) AS sql', [
    `ALTER ROLE ${APP_ROLE} WITH LOGIN PASSWORD %L`,
    password,
  ]);
  await pool.query(rows[0]!.sql);
}
