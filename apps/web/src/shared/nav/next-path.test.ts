import { describe, expect, it } from 'vitest';
import { HOME_PATH, safeNext, signInUrl } from './next-path';

describe('safeNext', () => {
  it('keeps a same-site path with its query', () => {
    expect(safeNext('/study?x=1')).toBe('/study?x=1');
  });
  it.each([null, undefined, '', 'https://evil.test', '//evil.test', '/\\evil', 'study'])(
    'falls back to Home for %s',
    (raw) => {
      expect(safeNext(raw)).toBe(HOME_PATH);
    },
  );
  it('does not loop back into sign-in or onboarding', () => {
    expect(safeNext('/sign-in?next=/home')).toBe(HOME_PATH);
    expect(safeNext('/onboarding')).toBe(HOME_PATH);
  });
  it('builds the sign-in URL with an encoded next', () => {
    expect(signInUrl('/study?a=1&b=2')).toBe('/sign-in?next=%2Fstudy%3Fa%3D1%26b%3D2');
  });
});
