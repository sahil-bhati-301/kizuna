import { randomBytes } from 'node:crypto';
import { createIdGenerator, type Clock, type Rng } from '@kizuna/kernel';

const UINT32_RANGE = 2 ** 32;
const POOL_WORDS = 256;

/**
 * A cryptographically secure `Rng` over `node:crypto` (closes backlog W00-5). Production only:
 * tests inject `createSeededRng`. Bytes are drawn in blocks to keep the syscall count low.
 */
export function createCryptoRng(): Rng {
  let pool = randomBytes(POOL_WORDS * 4);
  let offset = 0;
  const nextUint32 = (): number => {
    if (offset >= pool.length) {
      pool = randomBytes(POOL_WORDS * 4);
      offset = 0;
    }
    const value = pool.readUInt32LE(offset);
    offset += 4;
    return value;
  };
  return { nextUint32, next: () => nextUint32() / UINT32_RANGE };
}

/** The production UUIDv7 source: system clock plus crypto randomness, wired at the composition root. */
export function createCryptoIdGenerator(clock: Clock): () => string {
  return createIdGenerator({ clock, rng: createCryptoRng() });
}
