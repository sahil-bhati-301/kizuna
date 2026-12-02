import type { Trace } from './learning.js';

export type Stage = 'new' | 'learning' | 'young' | 'mature' | 'strong' | 'mastered';

/**
 * Trace stage (spec memory.md §4.6, W04-1 Q3a: half-open [1, 7), [7, 30), [30, 90), [90, ∞) days).
 * `null` means no trace row yet, or not yet seen in a lesson.
 */
export function traceStage(trace: Trace | null): Stage {
  if (trace === null) return 'new';
  if (trace.state !== 'graduated' || trace.memory === null) return 'learning';
  const s = trace.memory.stability;
  if (!(s >= 1)) return 'learning';
  if (s < 7) return 'young';
  if (s < 30) return 'mature';
  if (s < 90) return 'strong';
  return 'mastered';
}
