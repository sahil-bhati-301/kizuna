import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from './config.js';

const good = { DATABASE_URL: 'postgres://u:p@localhost/db', LOG_HASH_KEY: 'k'.repeat(32) };

describe('parseConfig', () => {
  it('applies defaults', () => {
    expect(parseConfig(good)).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3001,
      LOG_LEVEL: 'info',
      DATABASE_URL: good.DATABASE_URL,
    });
  });

  it('coerces PORT from a string', () => {
    expect(parseConfig({ ...good, PORT: '8080' }).PORT).toBe(8080);
  });

  it('names a missing variable on one line', () => {
    const { DATABASE_URL: _omit, ...env } = good;
    void _omit;
    let error: unknown;
    try {
      parseConfig(env);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const message = (error as ConfigError).message;
    expect(message).toContain('DATABASE_URL is required');
    expect(message).not.toContain('\n');
  });

  it('names a bad variable and never echoes its value', () => {
    let message = '';
    try {
      parseConfig({ ...good, PORT: 'not-a-port', LOG_HASH_KEY: 'secret' });
    } catch (e) {
      message = (e as ConfigError).message;
    }
    expect(message).toContain('PORT');
    expect(message).toContain('LOG_HASH_KEY');
    expect(message).not.toContain('not-a-port');
    expect(message).not.toContain('secret');
    expect(message).not.toContain('\n');
  });

  it('rejects an unknown LOG_LEVEL', () => {
    expect(() => parseConfig({ ...good, LOG_LEVEL: 'loud' })).toThrow(/LOG_LEVEL/);
  });
});
