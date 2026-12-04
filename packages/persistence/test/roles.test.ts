import { execFileSync, spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { applyRolePasswords } from '../src/index.js';
import { skipReason, startTestDatabase, type TestDatabase } from './harness.js';

const reason = skipReason();
const env = {
  APP_DB_PASSWORD: 'app-pw-1',
  WORKER_DB_PASSWORD: 'worker-pw-1',
  AUTH_DB_PASSWORD: 'auth-pw-1',
};

async function canLogin(base: string, user: string, password: string): Promise<boolean> {
  const u = new URL(base);
  u.username = user;
  u.password = password;
  const p = new pg.Pool({ connectionString: u.toString(), max: 1 });
  try {
    await p.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await p.end().catch(() => undefined);
  }
}

describe.skipIf(reason !== undefined)('db:roles (W06-4)', () => {
  let db: TestDatabase;
  let url: string;
  beforeAll(async () => {
    db = await startTestDatabase();
    url = (db.pool.options as { connectionString?: string }).connectionString!;
  }, 120_000);
  afterAll(async () => {
    await db?.stop();
  });

  it('sets the three passwords, idempotently, so each role can log in', async () => {
    await applyRolePasswords(db.pool, env);
    await applyRolePasswords(db.pool, env);
    expect(await canLogin(url, 'kizuna_app', 'app-pw-1')).toBe(true);
    expect(await canLogin(url, 'kizuna_worker', 'worker-pw-1')).toBe(true);
    expect(await canLogin(url, 'kizuna_auth', 'auth-pw-1')).toBe(true);
    expect(await canLogin(url, 'kizuna_app', 'wrong')).toBe(false);
  });

  it('rotates a password', async () => {
    await applyRolePasswords(db.pool, { ...env, APP_DB_PASSWORD: 'app-pw-2' });
    expect(await canLogin(url, 'kizuna_app', 'app-pw-2')).toBe(true);
    expect(await canLogin(url, 'kizuna_app', 'app-pw-1')).toBe(false);
  });

  it('names missing variables, never a value', async () => {
    const err = await applyRolePasswords(db.pool, { APP_DB_PASSWORD: 'secret-x' }).catch((e) => e);
    expect(String(err.message)).toContain('WORKER_DB_PASSWORD');
    expect(String(err.message)).not.toContain('secret-x');
  });

  it('the CLI never prints a password', async () => {
    // Compile to a private directory: rewriting the shared dist/ would race other
    // packages' tests under turbo. node_modules/ keeps dependency resolution working.
    const outDir = 'node_modules/.cache/roles-cli-test';
    execFileSync('pnpm', ['exec', 'tsc', '-p', 'tsconfig.build.json', '--outDir', outDir], {
      stdio: 'ignore',
    });
    const r = spawnSync('node', [`${outDir}/roles-cli.js`], {
      env: { ...process.env, ...env, DATABASE_URL: url },
      encoding: 'utf8',
    });
    const out = r.stdout + r.stderr;
    expect(r.status).toBe(0);
    expect(out).toContain('passwords set');
    for (const pw of Object.values(env)) expect(out).not.toContain(pw);
  }, 120_000);
});
