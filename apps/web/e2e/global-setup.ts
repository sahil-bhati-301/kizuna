import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { API_PORT, NETWORK_HOST, WEB_PORT } from './addresses';

const root = resolve(import.meta.dirname, '../../..');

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
  // The small fixed release in ./fixture, through the real loader.
  const dir = mkdtempSync(join(tmpdir(), 'kizuna-e2e-'));
  const json = readFileSync(resolve(import.meta.dirname, 'fixture/release.json'));
  const { semver } = (JSON.parse(json.toString()) as { manifest: { semver: string } }).manifest;
  const releaseDir = join(dir, semver);
  mkdirSync(releaseDir);
  const release = join(releaseDir, 'release.json.gz');
  writeFileSync(release, gzipSync(json));
  run('pnpm', ['--filter', '@kizuna/pipeline', 'release:load', release], { DATABASE_URL: owner });
  // The fixture is cut from a validated release, so its own report is empty.
  writeFileSync(join(releaseDir, 'report.json'), '{"dangling":[],"ruleCounts":{}}');
  run('pnpm', ['--filter', '@kizuna/pipeline', 'release:publish', releaseDir, '--web-only'], {});
  // The tests look into the database, and move time there.
  process.env.E2E_DATABASE_URL = owner;
  process.env.E2E_SHARED_SIGN_IN = join(dir, 'shared-sign-in.json');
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
      // The phone tests open the app as a phone does with `pnpm dev:phone` (W11-4).
      WEB_ORIGINS: `${origin},http://${NETWORK_HOST}:${WEB_PORT}`,
      CONTENT_FILES_DIR: dir,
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
      env: {
        ...process.env,
        API_ORIGIN: `http://127.0.0.1:${API_PORT}`,
        DEV_PHONE_HOST: NETWORK_HOST,
      },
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
    rmSync(dir, { recursive: true });
  };
}
