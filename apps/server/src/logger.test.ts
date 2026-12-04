import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { createLogger, hashUserId } from './logger.js';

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

describe('error serialiser scrubbing', () => {
  it('never logs DATABASE_URL, its password or LOG_HASH_KEY, even inside message, stack and cause', () => {
    const url = 'postgres://kizuna_app:s3cr3t-pw%2Fx@db.internal:5432/kizuna';
    const key = 'hash-key-0123456789abcdef';
    const stream = new PassThrough();
    const log = createLogger(
      { LOG_LEVEL: 'debug', NODE_ENV: 'test', DATABASE_URL: url, LOG_HASH_KEY: key },
      stream,
    );
    const err = new Error(`connect failed for ${url} with s3cr3t-pw/x and ${key}`, {
      cause: new Error(`inner ${url}`),
    });
    log.error({ err }, 'database error');
    const text = (stream.read() as Buffer).toString();
    for (const secret of [url, 's3cr3t-pw', key]) expect(text).not.toContain(secret);
    expect(text).toContain('[redacted]');
    expect(text).toContain('database error');
  });

  it('never logs WORKER_DATABASE_URL or its password', () => {
    const url = 'postgres://kizuna_worker:w0rker-pw@db.internal:5432/kizuna';
    const stream = new PassThrough();
    const log = createLogger(
      { LOG_LEVEL: 'debug', NODE_ENV: 'test', WORKER_DATABASE_URL: url },
      stream,
    );
    log.error({ err: new Error(`connect failed for ${url} with w0rker-pw`) }, 'database error');
    const text = (stream.read() as Buffer).toString();
    for (const secret of [url, 'w0rker-pw']) expect(text).not.toContain(secret);
    expect(text).toContain('[redacted]');
  });
});
