/** W03-4 Q3 a, Q5: which committed fingerprint the build compares with. */
import { describe, expect, it } from 'vitest';
import { previousSemver } from './report.ts';

describe('previousSemver', () => {
  it('is null when no older release is committed (0.1.0: empty baseline)', () => {
    expect(previousSemver([], '0.1.0')).toBeNull();
    expect(previousSemver(['0.1.0'], '0.1.0')).toBeNull();
  });

  it('picks the highest version below the current one, numerically', () => {
    expect(previousSemver(['0.1.0', '0.10.0', '0.9.1', '1.0.0', 'README.md'], '0.11.0')).toBe(
      '0.10.0',
    );
  });
});
