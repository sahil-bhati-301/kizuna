import type { Rng } from '@kizuna/kernel';
import type { SimConfig } from './population.js';

/** 'break' is a short geometric break; 'long_break' is part of a long (e.g. 7-day) break. */
export type AdherenceDay = 'study' | 'break' | 'long_break';

/**
 * Plans `days` days for one learner (W04-2 AC4, Q2a, Q4).
 *
 * - Long breaks: each block of `longBreakEveryDays` days gets one `longBreakDays` break at a seeded
 *   offset. It waits for a running short break to end and is dropped if it no longer fits.
 * - Short breaks alternate with study runs. A study run ends each day with probability p, then a
 *   break of geometric length (mean `meanBreakDays`) follows, then at least one study day.
 *   p is set so the overall study share, long breaks included, is `studyRate` (Q4).
 */
export function simulateAdherence(
  rng: Rng,
  days: number,
  adherence: SimConfig['adherence'],
): readonly AdherenceDay[] {
  const { studyRate, meanBreakDays, longBreakDays, longBreakEveryDays } = adherence;
  if (!Number.isInteger(days) || days < 0) {
    throw new RangeError(`days must be a non-negative integer: ${days}`);
  }
  if (!(meanBreakDays >= 1)) throw new RangeError(`meanBreakDays must be ≥ 1: ${meanBreakDays}`);
  if (!(Number.isInteger(longBreakEveryDays) && longBreakEveryDays > 0)) {
    throw new RangeError(`longBreakEveryDays must be a positive integer: ${longBreakEveryDays}`);
  }
  if (!(Number.isInteger(longBreakDays) && longBreakDays >= 0)) {
    throw new RangeError(`longBreakDays must be a non-negative integer: ${longBreakDays}`);
  }
  if (longBreakDays >= longBreakEveryDays) {
    throw new RangeError('longBreakDays must be shorter than longBreakEveryDays');
  }
  // Study share of the days outside long breaks.
  const free = 1 - longBreakDays / longBreakEveryDays;
  const studyShare = studyRate / free;
  if (!(studyShare > 0 && studyShare <= 1)) {
    throw new RangeError(`studyRate ${studyRate} is out of range for these long breaks`);
  }
  // Renewal cycle: study run (mean 1/p) then break (mean m); study share 1 / (1 + p·m).
  const pEndStudy = (1 - studyShare) / (studyShare * meanBreakDays);
  const qEndBreak = 1 / meanBreakDays;

  const out: AdherenceDay[] = [];
  let longOffset = -1;
  let pendingLong = 0;
  let longLeft = 0;
  let breakLeft = 0;
  let prev: AdherenceDay | null = null;

  for (let day = 0; day < days; day++) {
    const inBlock = day % longBreakEveryDays;
    if (inBlock === 0 && longBreakDays > 0) {
      longOffset = Math.floor(rng.next() * (longBreakEveryDays - longBreakDays + 1));
    }
    if (inBlock === longOffset && longBreakDays > 0) pendingLong++;

    let today: AdherenceDay;
    if (longLeft > 0) {
      longLeft--;
      today = 'long_break';
    } else if (breakLeft > 0) {
      breakLeft--;
      today = 'break';
    } else if (pendingLong > 0 && day + longBreakDays <= days) {
      pendingLong--;
      longLeft = longBreakDays - 1;
      today = 'long_break';
    } else {
      if (pendingLong > 0) pendingLong = 0; // no longer fits before the end
      // A break never directly follows a break, so 'break' runs are whole breaks.
      if (prev !== 'break' && rng.next() < pEndStudy) {
        breakLeft = geometric(rng, qEndBreak) - 1;
        today = 'break';
      } else {
        today = 'study';
      }
    }
    out.push(today);
    prev = today;
  }
  return out;
}

/** Geometric length ≥ 1 with per-day end probability q (mean 1/q); one `rng.next()` call. */
function geometric(rng: Rng, q: number): number {
  if (q >= 1) return 1;
  return 1 + Math.floor(Math.log(1 - rng.next()) / Math.log(1 - q));
}
