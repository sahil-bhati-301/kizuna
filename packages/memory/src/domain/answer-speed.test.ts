import { describe, expect, it } from 'vitest';
import { medianSeconds } from './answer-speed.js';

const times = (n: number, ms: number) => Array<number>(n).fill(ms);

describe('medianSeconds (W09-1 AC3)', () => {
  it('needs 20 answers', () => {
    expect(medianSeconds([])).toBeNull();
    expect(medianSeconds(times(19, 3000))).toBeNull();
    expect(medianSeconds(times(20, 3000))).toBe(3);
  });

  it('is the middle value, or the mean of the two middle ones, in any order', () => {
    // Sorted as numbers: as text, 10000 would come before 2000.
    const odd = [...times(10, 10_000), 4500, ...times(10, 2000)];
    const before = [...odd];
    expect(medianSeconds(odd)).toBe(4.5);
    expect(odd).toEqual(before);
    expect(medianSeconds([...times(10, 10_000), ...times(10, 2000)])).toBe(6);
  });

  it('is not moved by a few odd answer times', () => {
    expect(medianSeconds([1, 1, 60_000, 60_000, 60_000, ...times(20, 5000)])).toBe(5);
  });
});
