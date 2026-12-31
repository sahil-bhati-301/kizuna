/**
 * `pnpm sim:facets [--snapshot file] [--seed n] [--learners n] [--days n] [--out file]
 * [--commit sha]` (W04-4 AC1, AC2): runs the W04-3 workload gate over the facet matrix and writes
 * docs/plan/reports/W04-facet-experiment.md. Same seed, same bytes.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSeededRng } from '@kizuna/kernel';
import type { FacetFamily } from '@kizuna/memory';
import {
  DEFAULT_WORKLOAD_CONFIG,
  LAUNCH_FACETS,
  runWorkloadGate,
  type WorkloadConfig,
  type WorkloadSummary,
} from '../domain/workload.js';
import { DEFAULT_SEED, DEFAULT_SNAPSHOT, readSnapshot } from './workload.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
export const DEFAULT_REPORT = resolve(ROOT, 'docs/plan/reports/W04-facet-experiment.md');

export const FLAGGED_FACETS = ['reading_on', 'reading_kun', 'recognition'] as const;
export const NEW_LIMITS = [5, 10, 15] as const;
/** W04-2 Q2: typed latency median in seconds. */
export const TYPED_MEDIANS_S = [6, 10] as const;

export interface MatrixRun {
  readonly id: number;
  readonly label: string;
  readonly facets: readonly FacetFamily[];
  readonly newLimit: number;
  readonly typedMedianS: number;
}

/** AC1: launch; launch + each flagged facet; launch + all three; x limits x typed medians. */
export function buildMatrix(): MatrixRun[] {
  const sets: { label: string; facets: readonly FacetFamily[] }[] = [
    { label: 'launch', facets: LAUNCH_FACETS },
    ...FLAGGED_FACETS.map((f) => ({ label: `launch+${f}`, facets: [...LAUNCH_FACETS, f] })),
    { label: 'launch+all3', facets: [...LAUNCH_FACETS, ...FLAGGED_FACETS] },
  ];
  const runs: MatrixRun[] = [];
  for (const typedMedianS of TYPED_MEDIANS_S) {
    for (const set of sets) {
      for (const newLimit of NEW_LIMITS) {
        runs.push({
          id: runs.length + 1,
          label: set.label,
          facets: set.facets,
          newLimit,
          typedMedianS,
        });
      }
    }
  }
  return runs;
}

export interface RunRow {
  readonly run: MatrixRun;
  readonly verdict: 'pass' | 'fail';
  readonly passRate: number;
  readonly p50: number;
  readonly p90: number;
  /** Catch-up days as a share of studied days, pooled over learners. */
  readonly catchUpRate: number;
}

export function rowOf(run: MatrixRun, s: WorkloadSummary): RunRow {
  const studied = s.learners.reduce((n, l) => n + l.daysStudied, 0);
  const catchUp = s.learners.reduce((n, l) => n + l.catchUpDays, 0);
  return {
    run,
    verdict: s.verdict,
    passRate: s.passRate,
    p50: s.p50DailyMinutes,
    p90: s.p90DailyMinutes,
    catchUpRate: studied === 0 ? 0 : catchUp / studied,
  };
}

export interface ReportMeta {
  readonly seed: number;
  readonly commit: string;
  readonly learners: number;
  readonly days: number;
  readonly curriculum: string;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** AC2, AC4: the report, at most 80 lines, deterministic. */
export function renderReport(rows: readonly RunRow[], meta: ReportMeta): string {
  const lines = [
    '# W04 facet experiment',
    '',
    `Seed ${meta.seed} · base commit ${meta.commit} · curriculum ${meta.curriculum} · ${meta.learners} learners x ${meta.days} days per run · goal 10 min, retention 0.90.`,
    `Regenerate with \`pnpm sim:facets\`. ${rows.length} runs; each is the W04-3 workload gate.`,
    '',
    '| # | facets | new/day | typed s | gate | pass rate | p50 min | p90 min | catch-up |',
    '|---|---|---|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${r.run.id} | ${r.run.label} | ${r.run.newLimit} | ${r.run.typedMedianS} | ${r.verdict} | ${pct(r.passRate)} | ${r.p50.toFixed(2)} | ${r.p90.toFixed(2)} | ${pct(r.catchUpRate)} |`,
    ),
    '',
    'Columns: pass rate is the share of learners passing (gate needs 90%); p50 and p90 are daily review minutes pooled over studied learner-days; catch-up is catch-up days over studied days.',
    '',
    '## OPEN-Q answers used',
    '- W04-1 Q5-Q7: ts-fsrs 5.4.2 (FSRS-6), `enable_short_term=false`; lesson-day typed misses keep the next learning day.',
    '- W04-2 Q3-Q6: "I don\'t know" on typed answers only; 85% study rate includes 7-day breaks; R = 0.9^(t / (s e^-d)); ground-truth defaults not fitted to data, fixed by W09-6.',
    '- W04-3 Q4-Q11: capacity = goal / median latency; lessons spend budget; grace = first 3 study days after a break of 3+ days; pooled nearest-rank p50/p90; one lapse per trace per day.',
    '',
    '## Limits',
    '- Stub planner, not the W09 planner: the gate shows what a simple planner can hold, not what the real one will.',
    '- Simulated learners with parameters not fitted to data (W04-2, fixed by W09-6). No real data.',
    '- One seed; differences of a few points in pass rate are noise.',
  ];
  return `${lines.join('\n')}\n`;
}

function arg(argv: readonly string[], key: string): string | undefined {
  const i = argv.indexOf(`--${key}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

function gitCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT }).toString().trim();
  } catch {
    return 'unknown';
  }
}

export async function main(argv: readonly string[]): Promise<number> {
  const seed = Number(arg(argv, 'seed') ?? DEFAULT_SEED);
  const learners = Number(arg(argv, 'learners') ?? DEFAULT_WORKLOAD_CONFIG.learners);
  const days = Number(arg(argv, 'days') ?? DEFAULT_WORKLOAD_CONFIG.days);
  const out = resolve(arg(argv, 'out') ?? DEFAULT_REPORT);
  const curriculum = readSnapshot(resolve(arg(argv, 'snapshot') ?? DEFAULT_SNAPSHOT));
  const rows = buildMatrix().map((run) => {
    const config: WorkloadConfig = {
      ...DEFAULT_WORKLOAD_CONFIG,
      facets: run.facets,
      newLimit: run.newLimit,
      learners,
      days,
      sim: {
        ...DEFAULT_WORKLOAD_CONFIG.sim,
        latency: {
          ...DEFAULT_WORKLOAD_CONFIG.sim.latency,
          typed: {
            ...DEFAULT_WORKLOAD_CONFIG.sim.latency.typed,
            medianMs: run.typedMedianS * 1000,
          },
        },
      },
    };
    return rowOf(run, runWorkloadGate(createSeededRng(seed), config, curriculum).summary);
  });
  const report = renderReport(rows, {
    seed,
    commit: arg(argv, 'commit') ?? gitCommit(),
    learners,
    days,
    curriculum: curriculum.release.semver,
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, report);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
