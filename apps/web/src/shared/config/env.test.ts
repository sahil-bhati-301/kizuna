import { describe, expect, it } from 'vitest';
import { parseWebConfig, WebConfigError } from './env';

describe('parseWebConfig', () => {
  it('defaults to the local API', () => {
    expect(parseWebConfig({})).toEqual({ apiOrigin: 'http://localhost:3001' });
  });
  it('accepts an origin', () => {
    expect(parseWebConfig({ API_ORIGIN: 'https://api.example.com' }).apiOrigin).toBe(
      'https://api.example.com',
    );
  });
  it.each(['not a url', 'http://localhost:3001/v1', 'http://localhost:3001/'])(
    'rejects %s without echoing it',
    (bad) => {
      expect(() => parseWebConfig({ API_ORIGIN: bad })).toThrow(WebConfigError);
      expect(() => parseWebConfig({ API_ORIGIN: bad })).toThrow(
        /^Invalid web configuration: API_ORIGIN$/,
      );
    },
  );
});
