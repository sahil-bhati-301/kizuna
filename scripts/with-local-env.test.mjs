import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

test('passes on the exit code of the command', () => {
  assert.equal(run({}, 'exit', '3').status, 3);
  assert.equal(run({}).status, 2);
});
