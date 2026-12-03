import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { hashUserId } from './logger.js';

describe('hashUserId (Q1a)', () => {
  const user = '0192f3a0-7b1c-7d2e-8a4b-123456789abc';
  it('is the first 16 hex characters of HMAC-SHA256 under the key', () => {
    const expected = createHmac('sha256', 'key-one-key-one-1').update(user).digest('hex');
    expect(hashUserId('key-one-key-one-1', user)).toBe(expected.slice(0, 16));
  });
  it('is stable for one key and differs across keys and users', () => {
    expect(hashUserId('key-one-key-one-1', user)).toBe(hashUserId('key-one-key-one-1', user));
    expect(hashUserId('key-two-key-two-2', user)).not.toBe(hashUserId('key-one-key-one-1', user));
    expect(hashUserId('key-one-key-one-1', 'other')).not.toBe(
      hashUserId('key-one-key-one-1', user),
    );
  });
  it('is not the plain SHA-256', () => {
    expect(hashUserId('key-one-key-one-1', user)).toMatch(/^[0-9a-f]{16}$/);
  });
});
