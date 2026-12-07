import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import pg from 'pg';

const root = resolve(import.meta.dirname, '../../..');
const WEB_PORT = 3100;
const API_PORT = 3101;

function run(cmd: string, args: string[], env: Record<string, string>) {
  const res = spawnSync(cmd, args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    throw new Error(
      `${cmd} ${args.join(' ')} failed:\n${res.stdout.slice(-1500)}\n${res.stderr.slice(-1500)}`,
    );
  }
}

async function waitFor(url: string, children: ChildProcess[], ms = 180_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (children.some((c) => c.exitCode !== null))
      throw new Error(`a process exited while waiting for ${url}`);
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`timed out waiting for ${url}`);
}

/** Postgres in Testcontainers, migrations and roles, the API (dev mailer) and the web app. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const container = await new PostgreSqlContainer('postgres:16-alpine').start();
  const owner = container.getConnectionUri();
  const pw = () => randomBytes(12).toString('hex');
  const [appPw, workerPw, authPw] = [pw(), pw(), pw()];
  run('pnpm', ['db:migrate'], { DATABASE_URL: owner });
  run('pnpm', ['db:roles'], {
    DATABASE_URL: owner,
    APP_DB_PASSWORD: appPw,
    WORKER_DB_PASSWORD: workerPw,
    AUTH_DB_PASSWORD: authPw,
  });
  // /ready and the server's start-up need one current content release; an empty one is enough here.
  const pool = new pg.Pool({ connectionString: owner });
  await pool.query(
    `INSERT INTO content.content_release (semver, source_manifest, is_current, source, source_version, license)
     VALUES ('0.0.0-e2e', '{}', true, 'e2e', '0', 'e2e')`,
  );
  await pool.end();
  const asRole = (role: string, password: string) => {
    const url = new URL(owner);
    url.username = role;
    url.password = password;
    return url.toString();
  };

  const origin = `http://localhost:${WEB_PORT}`;
  const api = spawn('node', ['apps/server/dist/main.js'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(API_PORT),
      HOST: '127.0.0.1',
      LOG_LEVEL: 'warn',
      LOG_HASH_KEY: 'e2e-log-hash-key-0123456789',
      AUTH_SECRET: 'e2e-auth-secret-0123456789-0123456789',
      WEB_ORIGINS: origin,
      DATABASE_URL: asRole('kizuna_app', appPw),
      AUTH_DATABASE_URL: asRole('kizuna_auth', authPw),
    },
    stdio: 'inherit',
  });
  const web = spawn(
    'pnpm',
    ['--filter', '@kizuna/web', 'exec', 'next', 'dev', '--port', String(WEB_PORT)],
    {
      cwd: root,
      env: { ...process.env, API_ORIGIN: `http://127.0.0.1:${API_PORT}` },
      stdio: 'inherit',
    },
  );
  const children = [api, web];
  try {
    await waitFor(`http://127.0.0.1:${API_PORT}/health`, children);
    await waitFor(`${origin}/sign-in`, children);
  } catch (error) {
    children.forEach((c) => c.kill('SIGKILL'));
    await container.stop();
    throw error;
  }
  return async () => {
    for (const c of children) c.kill('SIGTERM');
    await container.stop();
  };
}
