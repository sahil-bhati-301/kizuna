import { afterEach, describe, expect, it, vi } from 'vitest';
import { newId } from '.';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const real = globalThis.crypto;

afterEach(() => vi.unstubAllGlobals());

/** As on a page over plain HTTP. */
const withoutRandomUUID = (getRandomValues: (array: Uint8Array<ArrayBuffer>) => Uint8Array) =>
  vi.stubGlobal('crypto', { getRandomValues });

describe('newId', () => {
  it('uses the function of the browser where there is one', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    vi.stubGlobal('crypto', { randomUUID: () => id });
    expect(newId()).toBe(id);
  });

  it('makes a UUID of version 4 without it, a new one each time', () => {
    withoutRandomUUID((array) => real.getRandomValues(array));
    const ids = Array.from({ length: 1000 }, newId);
    for (const id of ids) expect(id).toMatch(UUID_V4);
    expect(new Set(ids).size).toBe(1000);
  });

  it('keeps every random bit but the six that say which kind of UUID it is', () => {
    const fill = (value: number) => withoutRandomUUID((array) => array.fill(value));
    fill(0x00);
    expect(newId()).toBe('00000000-0000-4000-8000-000000000000');
    fill(0xff);
    expect(newId()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
  });
});
