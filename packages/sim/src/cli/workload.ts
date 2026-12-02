/**
 * `pnpm sim:workload [--snapshot file] [--seed n] [--learners n] [--days n] [--facets a,b]
 * [--new-limit n] [--report-only]` (W04-3 AC4, AC5): runs the workload gate on the W04-6
 * curriculum snapshot, prints the JSON summary and exits 1 on a failed verdict (0 with
 * `--report-only`, Q11a; 2 on bad input). Defaults: the launch
 * facet set and DEFAULT_WORKLOAD_CONFIG on content/sim/curriculum-0.1.1.json.gz, seed 20260302.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createSeededRng } from '@kizuna/kernel';
import { FACET_FAMILIES, type FacetFamily } from '@kizuna/memory';
import type { SimCurriculum } from '../domain/planner.js';
import {
  DEFAULT_WORKLOAD_CONFIG,
  runWorkloadGate,
  type WorkloadConfig,
} from '../domain/workload.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
export const DEFAULT_SNAPSHOT = resolve(ROOT, 'content/sim/curriculum-0.1.1.json.gz');
export const DEFAULT_SEED = 20260302;

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

class UsageError extends Error {}

function parseArgs(argv: readonly string[]) {
  const opts: Record<string, string> = {};
  let reportOnly = false;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (flag === '--report-only') {
      reportOnly = true;
      continue;
    }
    const value = argv[i + 1];
    if (!flag.startsWith('--') || value === undefined)
      throw new UsageError(`bad argument: ${flag}`);
    opts[flag.slice(2)] = value;
    i++;
  }
  const known = ['snapshot', 'seed', 'learners', 'days', 'facets', 'new-limit'];
  for (const key of Object.keys(opts)) {
    if (!known.includes(key)) throw new UsageError(`unknown option: --${key}`);
  }
  const int = (key: string, min: number, max: number): number | undefined => {
    const raw = opts[key];
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new UsageError(`bad --${key}: ${raw}`);
    return n;
  };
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
    seed: int('seed', 0, 0xffff_ffff) ?? DEFAULT_SEED,
    learners: int('learners', 1, 100_000),
    days: int('days', 1, 3650),
    newLimit: int('new-limit', 0, 1000),
    facets,
    reportOnly,
  };
}

export function readSnapshot(file: string): SimCurriculum {
  const data = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as SimCurriculum;
  if (data.format !== 'kizuna-sim-curriculum@1') {
    throw new UsageError(`${file}: not a kizuna-sim-curriculum@1 snapshot`);
  }
  return data;
}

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
  };
  const { json, verdict } = runWorkloadGate(createSeededRng(args.seed), config, curriculum);
  io.stdout(json);
  // Q11a: report-only prints the same summary but exits 0 on a failed verdict.
  return verdict === 'pass' || args.reportOnly ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2), {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
  });
}
