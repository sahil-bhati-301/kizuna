import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig, parseWorkerConfig } from './config.js';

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

  it('takes an http(s) address for the kanji files (W10-4)', () => {
    const url = 'https://cdn.kizuna.test';
    expect(parseConfig({ ...good, CONTENT_BASE_URL: url }).CONTENT_BASE_URL).toBe(url);
    for (const bad of ['cdn.kizuna.test', 'ftp://cdn.kizuna.test'])
      expect(() => parseConfig({ ...good, CONTENT_BASE_URL: bad })).toThrow(/CONTENT_BASE_URL/);
  });

  it('rejects an unknown LOG_LEVEL', () => {
    expect(() => parseConfig({ ...good, LOG_LEVEL: 'loud' })).toThrow(/LOG_LEVEL/);
  });
});

describe('parseWorkerConfig (W05-4 Q5a)', () => {
  const worker = {
    WORKER_DATABASE_URL: 'postgres://kizuna_worker:p@localhost/db',
    LOG_HASH_KEY: 'k'.repeat(32),
  };

  it('reads WORKER_DATABASE_URL and never DATABASE_URL', () => {
    const config = parseWorkerConfig({ ...worker, DATABASE_URL: 'postgres://kizuna_app:p@x/db' });
    expect(config).toMatchObject({
      WORKER_DATABASE_URL: worker.WORKER_DATABASE_URL,
      LOG_LEVEL: 'info',
      NODE_ENV: 'development',
    });
    expect(config).not.toHaveProperty('DATABASE_URL');
  });

  it('names a missing WORKER_DATABASE_URL on one line, even when DATABASE_URL is set', () => {
    expect(() =>
      parseWorkerConfig({
        DATABASE_URL: 'postgres://u:p@localhost/db',
        LOG_HASH_KEY: worker.LOG_HASH_KEY,
      }),
    ).toThrow(/^Invalid configuration: WORKER_DATABASE_URL is required$/);
  });
});
