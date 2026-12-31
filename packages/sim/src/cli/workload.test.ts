import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BRAKE_SHARE } from '@kizuna/drills';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SEEDS, main } from './workload.js';

// W04-3 AC4 and AC5: the CLI reads the W04-6 snapshot, prints the verdict and a JSON summary
// per seed (W09-4) and exits non-zero on a failed verdict; root `sim:workload` script and the CI workflow run it.

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SNAPSHOT = `${ROOT}content/sim/curriculum-0.1.1.json.gz`;

interface Output {
  format: string;
  verdict: 'pass' | 'fail';
  runs: {
    seed: number;
    summary: {
      format: string;
      verdict: 'pass' | 'fail';
      passRate: number;
      learners: unknown[];
      config: Record<string, unknown>;
    };
  }[];
}

async function run(args: string[]) {
  let out = '';
  const code = await main(['--snapshot', SNAPSHOT, ...args], { stdout: (s) => (out += s) });
  return { code, out, parsed: (out === '' ? null : JSON.parse(out)) as Output };
}
const TINY = ['--learners', '1', '--days', '3'];

describe('sim:workload CLI', () => {
  it('prints the verdict with a summary per seed and exits 0 on pass, 1 on fail', async () => {
    const { code, parsed } = await run(['--learners', '3', '--days', '30', '--seed', '1']);
    expect(Object.keys(parsed)).toEqual(['format', 'verdict', 'runs']);
    expect(parsed.format).toBe('kizuna-sim-gate@1');
    expect(parsed.runs.map((r) => r.seed)).toEqual([1]);
    expect(parsed.runs[0]!.summary.format).toBe('kizuna-sim-workload@2');
    expect(parsed.verdict).toBe(parsed.runs[0]!.summary.verdict);
    expect(code).toBe(parsed.verdict === 'pass' ? 0 : 1);
  }, 60_000);

  it('runs the three default seeds without --seed', async () => {
    expect(DEFAULT_SEEDS).toEqual([20260302, 20260303, 20260304]);
    expect((await run(TINY)).parsed.runs.map((r) => r.seed)).toEqual([...DEFAULT_SEEDS]);
  }, 60_000);

  it('runs the seeds of --seeds in their order, each as with --seed', async () => {
    const { parsed } = await run([...TINY, '--seeds', '9,4']);
    expect(parsed.runs.map((r) => r.seed)).toEqual([9, 4]);
    expect(parsed.runs[1]).toEqual((await run([...TINY, '--seed', '4'])).parsed.runs[0]);
  }, 60_000);

  it('passes only if every run passes', async () => {
    const args = ['--learners', '1', '--days', '5', '--seeds', '1,2,3,4,5,6,7,8'];
    const { code, parsed } = await run(args);
    const all = parsed.runs.every((r) => r.summary.verdict === 'pass');
    expect(parsed.verdict).toBe(all ? 'pass' : 'fail');
    expect(code).toBe(all ? 0 : 1);
  }, 60_000);

  it('hands --brake, --hard-stop, --new-limit, --reteach and --facets to the simulation', async () => {
    const usual = (await run([...TINY, '--seed', '1'])).parsed.runs[0]!.summary.config;
    expect(usual).toMatchObject({
      newLimit: 5,
      brakeShare: BRAKE_SHARE,
      hardStop: false,
      reteachStrength: 0.5,
    });
    const args = [
      '--brake',
      '0.5',
      '--hard-stop',
      '--new-limit',
      '7',
      '--reteach',
      '0',
      '--facets',
      'meaning',
    ];
    const { config } = (await run([...TINY, '--seed', '1', ...args])).parsed.runs[0]!.summary;
    expect(config).toMatchObject({
      newLimit: 7,
      facets: ['meaning'],
      brakeShare: 0.5,
      hardStop: true,
      reteachStrength: 0,
    });
  }, 60_000);

  it.each([
    ['--brake', 'much'],
    ['--seeds', '1,x'],
    ['--seed', '-1'],
    ['--seed', '1,2'],
    ['--speed', '3'],
  ])('exits 2 on bad input: %s %s', async (flag, value) => {
    const { code, out } = await run([...TINY, flag, value]);
    expect(code).toBe(2);
    expect(out).toBe('');
  });

  it('prints the same bytes for the same arguments', async () => {
    const args = ['--learners', '2', '--days', '20', '--seed', '9'];
    expect((await run(args)).out).toBe((await run(args)).out);
  }, 60_000);

  // No new kanji: the gate fails on progress at once, without a long run.
  const FAILING = ['--learners', '3', '--days', '10', '--seed', '3', '--new-limit', '0'];

  it('exits 1 on a failed verdict', async () => {
    const { code, parsed } = await run(FAILING);
    expect(parsed.verdict).toBe('fail');
    expect(code).toBe(1);
  }, 60_000);

  it('with --report-only exits 0 on a failed verdict and prints the same bytes (Q11a)', async () => {
    const { code, out, parsed } = await run([...FAILING, '--report-only']);
    expect(parsed.verdict).toBe('fail');
    expect(parsed.runs[0]!.summary.learners).toHaveLength(3);
    expect(typeof parsed.runs[0]!.summary.passRate).toBe('number');
    expect(out).toBe((await run(FAILING)).out);
    expect(code).toBe(0);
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

  // The gate fails on recall (W09-4 AC 5), so it must not block yet.
  it('runs the CI step report-only while the gate fails', () => {
    const ci = readFileSync(`${ROOT}.github/workflows/ci.yml`, 'utf8');
    const calls = ci.split('\n').filter((l) => /pnpm (-s |--silent )?sim:workload/.test(l));
    for (const line of calls) expect(line).toMatch(/sim:workload\b.*--report-only/);
  });

  it('silences the pnpm banner when CI pipes the JSON summary to a file', () => {
    const ci = readFileSync(`${ROOT}.github/workflows/ci.yml`, 'utf8');
    const piped = ci.split('\n').filter((l) => /sim:workload\b.*>/.test(l));
    expect(piped.length).toBeGreaterThan(0);
    for (const line of piped) expect(line).toMatch(/pnpm (-s|--silent) sim:workload\b/);
  });
});
