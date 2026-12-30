#!/usr/bin/env node
// Kizuna session helper: resume card, unsaved-work reminder, compaction notes. Plain Node, no dependencies.
// Hooks must never break a session: everything is wrapped, always exits 0, no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const stateDir = () => process.env.KIZUNA_STATE_DIR || path.join(os.homedir(), '.claude', 'kizuna');
// Marks that this session has already had its one unsaved-work reminder.
const reminderFile = (id) => path.join(stateDir(), `reminded-${String(id || 'unknown').replace(/[^\w-]/g, '_')}`);

function git(args, cwd) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}
const isDirty = (cwd) => Boolean(git(['status', '--porcelain'], cwd));

function readStdin() {
  try {
    const t = fs.readFileSync(0, 'utf8');
    return t.trim() ? JSON.parse(t) : {};
  } catch {
    return {};
  }
}
const out = (s) => process.stdout.write(`${s}\n`);

function resumeCards(root) {
  const cards = [];
  let status = '';
  try {
    status = fs.readFileSync(path.join(root, 'docs', 'plan', 'STATUS.md'), 'utf8');
  } catch {
    return cards;
  }
  const lines = status.split('\n').filter((l) => l.includes('⏸')).slice(0, 5);
  for (const line of lines) {
    const id = (line.match(/W\d\d-\d+/) || [])[0];
    if (!id) continue;
    let card = `Paused ${id}: ${line.replace(/\s+/g, ' ').trim().slice(0, 160)}`;
    try {
      const wp = fs.readFileSync(path.join(root, 'docs', 'plan', 'wp', `${id}.md`), 'utf8');
      const next = (wp.match(/NEXT ACTION:[^\n]*/) || [])[0];
      const cp = (wp.match(/Checkpoint commit:\s*[^·\n]*/) || [])[0];
      if (next) card += `\n  ${next.trim()}`;
      if (cp) card += `\n  ${cp.trim()}`;
    } catch {}
    cards.push(card);
  }
  return cards;
}

function sessionStart(input) {
  const cwd = input.cwd || process.cwd();
  const root = git(['rev-parse', '--show-toplevel'], cwd) || cwd;
  fs.rmSync(reminderFile(input.session_id), { force: true });
  const lines = resumeCards(root);
  if (isDirty(cwd)) lines.push('Uncommitted changes from a previous session: inspect git status/log before resuming.');
  if (!lines.length) return;
  const additionalContext = lines.join('\n').slice(0, 1500);
  out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
}

function stopReminder(input) {
  if (input.stop_hook_active) return;
  const cwd = input.cwd || process.cwd();
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
  if (!branch || ['main', 'HEAD'].includes(branch) || !isDirty(cwd)) return;
  const file = reminderFile(input.session_id);
  if (fs.existsSync(file)) return;
  // Written before blocking: if it cannot be written, the session is not blocked at all.
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  out(JSON.stringify({ decision: 'block', reason: 'Uncommitted work: commit and push it, or run /checkpoint if a WP is unfinished, before ending.' }));
}

function preCompact() {
  out(
    'When summarising, keep verbatim: the WP id, the current loop step, the NEXT ACTION, all open review findings, and the full tried-and-rejected (do not retry) list.',
  );
}

try {
  const input = readStdin();
  switch (process.argv[2]) {
    case 'session-start': sessionStart(input); break;
    case 'stop-reminder': stopReminder(input); break;
    case 'pre-compact': preCompact(); break;
    default: out('usage: session.mjs session-start|stop-reminder|pre-compact');
  }
} catch {
  // never break a session
}
process.exitCode = 0;
