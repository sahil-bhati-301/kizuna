/**
 * `pnpm sim:workload [--snapshot file] [--seed n | --seeds a,b] [--learners n] [--days n]
 * [--facets a,b] [--new-limit n] [--brake share] [--retention r]
 * [--reteach strength] [--hard-stop] [--report-only]` (W04-3 AC4, AC5;
 * W09-4): runs the workload gate on the W04-6 curriculum snapshot once per seed, prints the verdict
 * with every summary as JSON and exits 1 if a run fails (0 with `--report-only`, Q11a; 2 on bad
 * input). Defaults: DEFAULT_WORKLOAD_CONFIG on content/sim/curriculum-0.1.1.json.gz, DEFAULT_SEEDS.
 */
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FACET_FAMILIES, type FacetFamily } from '@kizuna/memory';
import type { SimCurriculum } from '../domain/curriculum.js';
import { DEFAULT_WORKLOAD_CONFIG, type WorkloadConfig } from '../domain/workload.js';
import { runGates } from './run-gates.js';
import { readSnapshot, UsageError } from './snapshot.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
export const DEFAULT_SNAPSHOT = resolve(ROOT, 'content/sim/curriculum-0.1.1.json.gz');
export const DEFAULT_SEED = 20260302;
export const DEFAULT_SEEDS: readonly number[] = [DEFAULT_SEED, 20260303, 20260304];

const MAX_SEED = 0xffff_ffff;

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

function parseArgs(argv: readonly string[]) {
  const opts: Record<string, string> = {};
  const switches = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (flag === '--report-only' || flag === '--hard-stop') {
      switches.add(flag);
      continue;
    }
    const value = argv[i + 1];
    if (!flag.startsWith('--') || value === undefined)
      throw new UsageError(`bad argument: ${flag}`);
    opts[flag.slice(2)] = value;
    i++;
  }
  const known = [
    'snapshot',
    'seed',
    'seeds',
    'learners',
    'days',
    'facets',
    'new-limit',
    'brake',
    'retention',
    'reteach',
  ];
  for (const key of Object.keys(opts)) {
    if (!known.includes(key)) throw new UsageError(`unknown option: --${key}`);
  }
  const parse = (key: string, raw: string, min: number, max: number, isWhole: boolean) => {
    const n = Number(raw);
    if (raw.trim() === '' || !(n >= min && n <= max) || (isWhole && !Number.isInteger(n)))
      throw new UsageError(`bad --${key}: ${raw}`);
    return n;
  };
  const number = (key: string, min: number, max: number, isWhole = true) => {
    const raw = opts[key];
    return raw === undefined ? undefined : parse(key, raw, min, max, isWhole);
  };
  if (opts.seed !== undefined && opts.seeds !== undefined)
    throw new UsageError('give --seed or --seeds, not both');
  const seed = number('seed', 0, MAX_SEED);
  const seeds =
    seed === undefined
      ? opts.seeds?.split(',').map((raw) => parse('seeds', raw, 0, MAX_SEED, true))
      : [seed];
  let facets: FacetFamily[] | undefined;
  if (opts.facets !== undefined) {
    facets = opts.facets.split(',').map((f) => {
      if (!(FACET_FAMILIES as readonly string[]).includes(f)) {
        throw new UsageError(`unknown facet: ${f}`);
      }
      return f as FacetFamily;
    });
  }
  return {
    snapshot: resolve(opts.snapshot ?? DEFAULT_SNAPSHOT),
    seeds: seeds ?? DEFAULT_SEEDS,
    learners: number('learners', 1, 100_000),
    days: number('days', 1, 3650),
    newLimit: number('new-limit', 0, 1000),
    brakeShare: number('brake', 0, 10, false),
    retention: number('retention', 0.8, 0.95, false),
    reteach: number('reteach', 0, 1, false),
    hardStop: switches.has('--hard-stop'),
    facets,
    reportOnly: switches.has('--report-only'),
  };
}

/** ADR-0003: 0 shows the gate without the assumption that teaching again helps. */
const simWith = (reteachStrength: number): WorkloadConfig['sim'] => {
  const { sim } = DEFAULT_WORKLOAD_CONFIG;
  return { ...sim, memory: { ...sim.memory, reteachStrength } };
};

/** Runs the gate; resolves to the exit code (0 pass, 1 fail, 2 bad input). */
export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  let args: ReturnType<typeof parseArgs>;
  let curriculum: SimCurriculum;
  try {
    args = parseArgs(argv);
    curriculum = readSnapshot(args.snapshot);
  } catch (e) {
    io.stderr?.(`${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }
  const config: WorkloadConfig = {
    ...DEFAULT_WORKLOAD_CONFIG,
    ...(args.facets ? { facets: args.facets } : {}),
    ...(args.learners !== undefined ? { learners: args.learners } : {}),
    ...(args.days !== undefined ? { days: args.days } : {}),
    ...(args.newLimit !== undefined ? { newLimit: args.newLimit } : {}),
    ...(args.retention !== undefined ? { retention: args.retention } : {}),
    ...(args.reteach !== undefined ? { sim: simWith(args.reteach) } : {}),
    brakeShare: args.brakeShare,
    hardStop: args.hardStop,
  };
  const summaries = await runGates(
    args.seeds.map((seed) => ({ seed, config })),
    args.snapshot,
    curriculum,
  );
  const runs = args.seeds.map((seed, i) => ({ seed, summary: summaries[i]! }));
  const verdict = runs.every((r) => r.summary.verdict === 'pass') ? 'pass' : 'fail';
  io.stdout(`${JSON.stringify({ format: 'kizuna-sim-gate@1', verdict, runs }, null, 2)}\n`);
  // Q11a: report-only prints the same but exits 0 on a failed verdict.
  return verdict === 'pass' || args.reportOnly ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2), {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
  });
}
