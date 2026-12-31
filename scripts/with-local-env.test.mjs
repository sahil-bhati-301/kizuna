import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./with-local-env.mjs', import.meta.url));
const run = (env, ...args) => {
  const base = { ...process.env };
  delete base.DATABASE_URL;
  return spawnSync(process.execPath, [script, ...args], {
    env: { ...base, ...env },
    encoding: 'utf8',
  });
};

test('fills in the local database, and keeps a DATABASE_URL that is already set', () => {
  assert.match(run({}, 'node', '-p', 'process.env.DATABASE_URL').stdout, /@localhost:5432\/kizuna/);
  assert.equal(
    run(
      { DATABASE_URL: 'postgres://other' },
      'node',
      '-p',
      'process.env.DATABASE_URL',
    ).stdout.trim(),
    'postgres://other',
  );
});

test('names the folder of the kanji files, wherever the command runs', () => {
  const dir = run({}, 'node', '-p', 'process.env.CONTENT_FILES_DIR').stdout.trim();
  assert.match(dir, /apps[\\/]pipeline[\\/]dist[\\/]release$/);
  assert.ok(isAbsolute(dir));
});

test('passes on the exit code of the command', () => {
  assert.equal(run({}, 'exit', '3').status, 3);
  assert.equal(run({}).status, 2);
});
