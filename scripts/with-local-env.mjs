#!/usr/bin/env node
// Runs a command with the local development settings filled in, on Windows, macOS and Linux:
//   node scripts/with-local-env.mjs <command> [args...]
// Variables that are already set win, so CI and deploys pass their own DATABASE_URL.
import { spawnSync } from 'node:child_process';

const defaults = {
  DATABASE_URL: 'postgres://kizuna:kizuna@localhost:5432/kizuna',
  // Local only: the server refuses to start without one. Production sets its own secret.
  LOG_HASH_KEY: 'local-development-log-hash-key',
};

const env = { ...process.env };
for (const [name, value] of Object.entries(defaults)) env[name] ||= value;

const command = process.argv.slice(2).join(' ');
if (!command) {
  console.error('usage: with-local-env.mjs <command> [args...]');
  process.exit(2);
}
// Ctrl+C reaches the child too; wait for it to finish instead of dying first.
process.on('SIGINT', () => {});
// A shell is needed on Windows, where pnpm is a .cmd file. The arguments come from package.json.
const { status } = spawnSync(command, { env, stdio: 'inherit', shell: true });
process.exit(status ?? 1);
