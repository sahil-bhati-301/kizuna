import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'session.mjs');

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kizuna-test-'));
});

function run(cmd, input) {
  const r = spawnSync('node', [SCRIPT, cmd], {
    input: JSON.stringify(input ?? {}),
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, KIZUNA_STATE_DIR: path.join(dir, 'state') },
  });
  assert.equal(r.status, 0);
  return r.stdout.trim();
}
function makeRepo(branch) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'kizuna-repo-'));
  const g = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  g('init', '-q', '-b', branch);
  g('config', 'user.email', 't@t');
  g('config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), '1');
  g('add', '.');
  g('commit', '-qm', 'init');
  return repo;
}

test('stop-reminder: never blocks with stop_hook_active, blocks only once per session', () => {
  const repo = makeRepo('wp/W07-2-thing');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'changed');
  const ev = { session_id: 'sg', cwd: repo, hook_event_name: 'Stop' };
  assert.equal(run('stop-reminder', { ...ev, stop_hook_active: true }), '');
  const o = JSON.parse(run('stop-reminder', { ...ev, stop_hook_active: false }));
  assert.equal(o.decision, 'block');
  assert.match(o.reason, /\/checkpoint/);
  assert.equal(run('stop-reminder', ev), '');
  run('session-start', ev); // a restarted session may be reminded again
  assert.equal(JSON.parse(run('stop-reminder', ev)).decision, 'block');
});

test('stop-reminder also covers cloud session branches', () => {
  const repo = makeRepo('claude/project-thread-abc');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'changed');
  assert.equal(JSON.parse(run('stop-reminder', { session_id: 'c', cwd: repo })).decision, 'block');
});

test('stop-reminder ignores main and clean trees', () => {
  const main = makeRepo('main');
  fs.writeFileSync(path.join(main, 'a.txt'), 'changed');
  assert.equal(run('stop-reminder', { session_id: 'x', cwd: main }), '');
  assert.equal(run('stop-reminder', { session_id: 'y', cwd: makeRepo('wp/W01-1-x') }), '');
});

test('session-start shows paused WPs and unsaved work, and is silent otherwise', () => {
  const repo = makeRepo('wp/W07-2-thing');
  assert.equal(run('session-start', { session_id: 'ss0', cwd: repo }), '');
  fs.mkdirSync(path.join(repo, 'docs/plan/wp'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs/plan/STATUS.md'), '| W07-2 | ⏸ paused (owner-stop) · resume: /wp W07-2 |\n| W07-3 | todo |\n');
  fs.writeFileSync(path.join(repo, 'docs/plan/wp/W07-2.md'), '## Checkpoint\nBranch: wp/W07-2 · Checkpoint commit: abc123 (pushed)\nNEXT ACTION: Write the parser test.\n');
  const o = JSON.parse(run('session-start', { session_id: 'ss1', cwd: repo }));
  const t = o.hookSpecificOutput.additionalContext;
  assert.equal(o.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(t, /Paused W07-2/);
  assert.doesNotMatch(t, /W07-3/);
  assert.match(t, /NEXT ACTION: Write the parser test\./);
  assert.match(t, /Checkpoint commit: abc123/);
  assert.match(t, /Uncommitted changes from a previous session/);
});

test('pre-compact prints instructions; format-file exits 0 silently', () => {
  assert.match(run('pre-compact', {}), /NEXT ACTION/);
  const r = spawnSync('node', [path.join(HERE, 'format-file.mjs')], { input: '{"tool_input":{"file_path":"/nonexistent"}}', encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});
