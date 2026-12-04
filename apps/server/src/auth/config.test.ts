// W06-1 AC5, AC6: `WEB_ORIGINS` (Origin allow-list) and `TRUST_PROXY` (X-Forwarded-For) come from
// config. Expected: `parseConfig` parses `WEB_ORIGINS` (comma-separated origins) to a string
// array of origins and `TRUST_PROXY` to a boolean (absent = false).
import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../config.js';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/kizuna',
  LOG_HASH_KEY: 'test-hash-key-0123456789',
  WEB_ORIGINS: 'https://kizuna.test',
};

describe('auth config (W06-1)', () => {
  it('parses WEB_ORIGINS into a list of origins', () => {
    const config = parseConfig({
      ...base,
      WEB_ORIGINS: 'https://kizuna.test, https://staging.kizuna.test',
    }) as unknown as { WEB_ORIGINS: readonly string[] };
    expect(config.WEB_ORIGINS).toEqual(['https://kizuna.test', 'https://staging.kizuna.test']);
  });

  it('rejects a WEB_ORIGINS entry that is not an origin, naming the variable only', () => {
    let error: unknown;
    try {
      parseConfig({ ...base, WEB_ORIGINS: 'https://kizuna.test,not a url' });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).message).toContain('WEB_ORIGINS');
    expect((error as Error).message).not.toContain('not a url');
  });

  it('reads TRUST_PROXY as a boolean, off when absent', () => {
    const off = parseConfig(base) as unknown as { TRUST_PROXY: boolean };
    expect(off.TRUST_PROXY).toBe(false);
    const on = parseConfig({ ...base, TRUST_PROXY: 'true' }) as unknown as {
      TRUST_PROXY: boolean;
    };
    expect(on.TRUST_PROXY).toBe(true);
    const no = parseConfig({ ...base, TRUST_PROXY: 'false' }) as unknown as {
      TRUST_PROXY: boolean;
    };
    expect(no.TRUST_PROXY).toBe(false);
  });
});
