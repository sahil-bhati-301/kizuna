import { createFixedClock, isUuidV7 } from '@kizuna/kernel';
import { describe, expect, it } from 'vitest';
import { createCryptoIdGenerator, createCryptoRng } from './ids.js';

describe('crypto id source', () => {
  it('makes UUIDv7 values that are unique and increasing', () => {
    const newId = createCryptoIdGenerator(createFixedClock(new Date('2026-12-03T00:00:00Z')));
    const ids = Array.from({ length: 2_000 }, newId);
    expect(ids.every(isUuidV7)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
  });

  it('gives uint32 and unit-interval values, and refills its pool', () => {
    const rng = createCryptoRng();
    for (let i = 0; i < 1_000; i++) {
      const u = rng.nextUint32();
      expect(Number.isInteger(u) && u >= 0 && u < 2 ** 32).toBe(true);
      const f = rng.next();
      expect(f >= 0 && f < 1).toBe(true);
    }
  });

  it('is not repeatable between instances', () => {
    expect(createCryptoRng().nextUint32()).not.toBe(createCryptoRng().nextUint32());
  });
});
