import type { Clock } from '@kizuna/kernel';

export interface RateLimiter {
  /** Seconds until `key` may try again, or 0 when it is under the limit now. */
  retryAfter(key: string): number;
  /** Counts one attempt for `key`. */
  hit(key: string): void;
}

/** Above this many keys, a hit sweeps out the keys whose window has passed. */
const SWEEP_AT = 10_000;

/**
 * Sliding-window limiter in memory (W06-1 AC6): at most `limit` hits per key in any `windowMs`.
 * Time comes from the injected clock. One API process: limits are per instance (backlog: a shared
 * store when the API runs more than one instance).
 */
export function createRateLimiter(opts: {
  clock: Clock;
  limit: number;
  windowMs: number;
}): RateLimiter {
  const hits = new Map<string, number[]>();
  const live = (key: string, now: number): number[] => {
    const kept = (hits.get(key) ?? []).filter((t) => t > now - opts.windowMs);
    if (kept.length === 0) hits.delete(key);
    else hits.set(key, kept);
    return kept;
  };
  return {
    retryAfter(key) {
      const now = opts.clock.now().getTime();
      const kept = live(key, now);
      if (kept.length < opts.limit) return 0;
      const oldest = kept[kept.length - opts.limit]!;
      return Math.max(1, Math.ceil((oldest + opts.windowMs - now) / 1000));
    },
    hit(key) {
      const now = opts.clock.now().getTime();
      if (hits.size > SWEEP_AT) for (const k of [...hits.keys()]) live(k, now);
      hits.set(key, [...live(key, now), now]);
    },
  };
}
