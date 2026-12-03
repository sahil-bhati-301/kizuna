import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { main } from './workload.js';

// W04-3 AC4 and AC5: the CLI reads the W04-6 snapshot, prints the JSON summary and exits non-zero
// on a failed verdict; root `sim:workload` script and the CI workflow run it.

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SNAPSHOT = `${ROOT}content/sim/curriculum-0.1.1.json.gz`;

async function run(args: string[]) {
  let out = '';
  const code = await main(['--snapshot', SNAPSHOT, ...args], { stdout: (s) => (out += s) });
  return { code, out };
}

describe('sim:workload CLI', () => {
  it('prints a JSON summary and exits 0 on pass, 1 on fail', async () => {
    const { code, out } = await run(['--learners', '3', '--days', '30', '--seed', '1']);
    const summary = JSON.parse(out) as { verdict: 'pass' | 'fail' };
    expect(['pass', 'fail']).toContain(summary.verdict);
    expect(code).toBe(summary.verdict === 'pass' ? 0 : 1);
  }, 60_000);

  it('prints the same bytes for the same seed', async () => {
    const args = ['--learners', '2', '--days', '20', '--seed', '9'];
    expect((await run(args)).out).toBe((await run(args)).out);
  }, 60_000);

  it('exits 1 for the overloaded config (all facets, 30 new a day)', async () => {
    const { code, out } = await run([
      '--learners',
      '5',
      '--days',
      '180',
      '--seed',
      '3',
      '--facets',
      'meaning,context,word_meaning,reading_on,reading_kun,recognition',
      '--new-limit',
      '30',
    ]);
    expect((JSON.parse(out) as { verdict: string }).verdict).toBe('fail');
    expect(code).toBe(1);
  }, 120_000);

  // Q11a: report-only mode for CI until the W04-4 ADR; a failed verdict still prints, exits 0.
  const OVERLOADED = [
    '--learners',
    '5',
    '--days',
    '180',
    '--seed',
    '3',
    '--facets',
    'meaning,context,word_meaning,reading_on,reading_kun,recognition',
    '--new-limit',
    '30',
  ];

  it('with --report-only exits 0 on a failed verdict and still prints verdict and summary (Q11a)', async () => {
    const { code, out } = await run([...OVERLOADED, '--report-only']);
    const summary = JSON.parse(out) as { verdict: string; passRate: number; learners: unknown[] };
    expect(summary.verdict).toBe('fail');
    expect(summary.learners).toHaveLength(5);
    expect(typeof summary.passRate).toBe('number');
    expect(code).toBe(0);
  }, 120_000);

  it('--report-only does not change the summary bytes (Q11a)', async () => {
    const args = ['--learners', '2', '--days', '20', '--seed', '9'];
    expect((await run([...args, '--report-only'])).out).toBe((await run(args)).out);
  }, 60_000);
});

describe('CI wiring (AC5)', () => {
  it('has a root sim:workload script', () => {
    const pkg = JSON.parse(readFileSync(`${ROOT}package.json`, 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['sim:workload']).toBeTruthy();
  });

  it('runs pnpm sim:workload in the CI workflow', () => {
    expect(readFileSync(`${ROOT}.github/workflows/ci.yml`, 'utf8')).toMatch(
      /pnpm (-s |--silent )?sim:workload/,
    );
  });

  it('runs the CI step report-only until the W04-4 ADR (Q11a)', () => {
    const ci = readFileSync(`${ROOT}.github/workflows/ci.yml`, 'utf8');
    const calls = ci.split('\n').filter((l) => /pnpm (-s |--silent )?sim:workload/.test(l));
    expect(calls.length).toBeGreaterThan(0);
    for (const line of calls) expect(line).toMatch(/sim:workload\b.*--report-only/);
  });

  it('silences the pnpm banner when CI pipes the JSON summary to a file', () => {
    const ci = readFileSync(`${ROOT}.github/workflows/ci.yml`, 'utf8');
    const piped = ci.split('\n').filter((l) => /sim:workload\b.*>/.test(l));
    expect(piped.length).toBeGreaterThan(0);
    for (const line of piped) expect(line).toMatch(/pnpm (-s|--silent) sim:workload\b/);
  });
});
