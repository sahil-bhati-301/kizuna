/** `pnpm db:roles`: sets the app, worker and auth role passwords on the owner connection. */
import pg from 'pg';
import { applyRolePasswords, ROLE_PASSWORD_ENV } from './index.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('db:roles: DATABASE_URL (owner connection) is required');
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  const roles = await applyRolePasswords(pool, process.env);
  console.log(`db:roles: passwords set for ${roles.join(', ')}`);
} catch (e) {
  // Print the message only, with any password value masked.
  let message = e instanceof Error ? e.message : 'unknown error';
  for (const name of Object.values(ROLE_PASSWORD_ENV)) {
    const secret = process.env[name];
    if (secret) message = message.split(secret).join('***');
  }
  console.error(`db:roles failed: ${message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
