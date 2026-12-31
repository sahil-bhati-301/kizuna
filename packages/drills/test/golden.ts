import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/** Expected plans, and what made them. */
export interface GoldenPlans {
  readonly planner: string;
  readonly release: string;
  readonly plans: unknown;
}

const UPDATE =
  'UPDATE_GOLDEN=1 pnpm --filter @kizuna/drills exec vitest run test/planner.test.ts -t golden';

/** What is wrong with the stored plans, or null. */
export function goldenProblem(stored: GoldenPlans | null, now: GoldenPlans): string | null {
  const samePlans = JSON.stringify(stored?.plans) === JSON.stringify(now.plans);
  const sameSource = stored?.planner === now.planner && stored.release === now.release;
  if (samePlans && sameSource) return null;
  if (sameSource)
    return `The plans changed, but PLANNER_VERSION is still ${now.planner}. If the change is meant, give it a new version, then run: ${UPDATE}`;
  return `The golden plans were made by another planner or release. Check the change, then run: ${UPDATE}`;
}

/**
 * Compares with the stored plans. Unlike a Vitest snapshot, the file cannot be updated while the
 * planner version and the release stay the same.
 */
export function checkGolden(url: URL, now: GoldenPlans): void {
  const stored = existsSync(url) ? (JSON.parse(readFileSync(url, 'utf8')) as GoldenPlans) : null;
  const problem = goldenProblem(stored, now);
  if (problem === null) return;
  const isUnversioned = stored?.planner === now.planner && stored.release === now.release;
  if (process.env.UPDATE_GOLDEN !== '1' || isUnversioned) throw new Error(problem);
  writeFileSync(url, `${JSON.stringify(now, null, 2)}\n`);
}
