/**
 * `pnpm sim:facets [--snapshot file] [--seed n] [--learners n] [--days n] [--out file]
 * [--commit sha]` (W04-4 AC1, AC2): runs the W04-3 workload gate over the facet matrix and writes
 * docs/plan/reports/W09-facet-experiment.md. Same seed, same bytes.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FacetFamily } from '@kizuna/memory';
import {
  DEFAULT_WORKLOAD_CONFIG,
  LAUNCH_FACETS,
  type WorkloadConfig,
  type WorkloadSummary,
} from '../domain/workload.js';
import { runGates } from './run-gates.js';
import { readSnapshot } from './snapshot.js';
import { DEFAULT_SEED, DEFAULT_SNAPSHOT } from './workload.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
export const DEFAULT_REPORT = resolve(ROOT, 'docs/plan/reports/W09-facet-experiment.md');

const OLD_REPORT = resolve(ROOT, 'docs/plan/reports/W04-facet-experiment.md');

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
  /** Share of learners who stay within their time. */
  readonly passRate: number;
  readonly p50: number;
  readonly p90: number;
  /** Due reviews answered right; and without the items the learner was stuck on by then. */
  readonly recall: number;
  readonly recallWithoutStuck: number;
  /** New kanji the middle learner met. */
  readonly medianKanji: number;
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
    recall: s.recall.due.share,
    recallWithoutStuck: s.recall.dueWithoutStuck.share,
    medianKanji: s.gate.progress.medianKanji,
    catchUpRate: studied === 0 ? 0 : catchUp / studied,
  };
}

/** The old p50 and p90 by run number, as printed in the W04 report. */
export function readOldFigures(report: string): ReadonlyMap<number, string> {
  const cells = report.split('\n').map((line) => line.split('|').map((c) => c.trim()));
  return new Map(
    cells.filter((c) => /^\d+$/.test(c[1] ?? '')).map((c) => [Number(c[1]), `${c[7]} / ${c[8]}`]),
  );
}

export interface ReportMeta {
  readonly seed: number;
  readonly commit: string;
  readonly learners: number;
  readonly days: number;
  readonly curriculum: string;
  readonly old: ReadonlyMap<number, string>;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** AC2, AC4: the report, at most 80 lines, deterministic. */
export function renderReport(rows: readonly RunRow[], meta: ReportMeta): string {
  const lines = [
    '# W09 facet experiment',
    '',
    `Seed ${meta.seed} · base commit ${meta.commit} · curriculum ${meta.curriculum} · ${meta.learners} learners x ${meta.days} days per run · goal 10 min, retention 0.90.`,
    `Regenerate with \`pnpm sim:facets\`. ${rows.length} runs; each is the workload gate with the app's planner (W09-4).`,
    '',
    '| # | facets | new/day | typed s | gate | within time | recall | without stuck | kanji met | p50 / p90 min | old p50 / p90 | catch-up |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${[
          r.run.id,
          r.run.label,
          r.run.newLimit,
          r.run.typedMedianS,
          r.verdict,
          pct(r.passRate),
          pct(r.recall),
          pct(r.recallWithoutStuck),
          r.medianKanji,
          `${r.p50.toFixed(2)} / ${r.p90.toFixed(2)}`,
          meta.old.get(r.run.id) ?? '',
          pct(r.catchUpRate),
        ].join(' | ')} |`,
    ),
    '',
    'The gate needs all three: at least 90% of learners within their time, at least 80% recall, and at least 200 kanji met by the middle learner in 180 days.',
    '',
    'Columns: "within time" is the share of learners with at most 10 minutes of review on 90% of their study days, and catch-up only after a break. "Recall" is the share of due reviews answered right; "without stuck" leaves out items missed on five study days in a row. p50 and p90 are daily review minutes over all study days. "Old" is the same setting in [W04-facet-experiment.md](W04-facet-experiment.md): stub planner, learners who forgot too fast; no learner stayed within the time there.',
    '',
    '## Limits',
    '- Simulated learners with parameters not fitted to data (W04-2, fixed by W09-6). No real data.',
    '- One seed; differences of a few points are noise.',
    "- Review time leaves out the first questions of a new item and its lesson card, as in W04. The session's time limit does count them.",
    '- New kanji come before new words, and words do not count towards the daily limit (rule of the simulation until W10-2).',
    '- `recognition` has only choice questions here; the planner still reserves time for typed ones.',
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
  const snapshot = resolve(arg(argv, 'snapshot') ?? DEFAULT_SNAPSHOT);
  const curriculum = readSnapshot(snapshot);
  const matrix = buildMatrix();
  const runs = matrix.map((run) => {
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
    return { seed, config };
  });
  const summaries = await runGates(runs, snapshot, curriculum);
  const rows = matrix.map((run, i) => rowOf(run, summaries[i]!));
  const report = renderReport(rows, {
    seed,
    commit: arg(argv, 'commit') ?? gitCommit(),
    learners,
    days,
    curriculum: curriculum.release.semver,
    old: readOldFigures(readFileSync(OLD_REPORT, 'utf8')),
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, report);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
