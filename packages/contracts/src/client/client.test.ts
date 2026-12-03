import { describe, expect, it } from 'vitest';
import { createApiClient } from './client.js';

describe('typed client', () => {
  it('calls /health through a stub fetch and types the response', async () => {
    const seen: string[] = [];
    const client = createApiClient({
      baseUrl: 'http://localhost',
      fetch: async (req: Request) => {
        seen.push(`${req.method} ${new URL(req.url).pathname}`);
        return Response.json({ status: 'ok' });
      },
    });
    const { data, error } = await client.GET('/health');
    expect(seen).toEqual(['GET /health']);
    expect(error).toBeUndefined();
    expect(data?.status).toBe('ok');
  });

  it('rejects wrong fields and unknown paths at compile time', async () => {
    const client = createApiClient({
      baseUrl: 'http://localhost',
      fetch: async () => Response.json({ status: 'ok' }),
    });
    const { data } = await client.GET('/health');
    // @ts-expect-error `nope` is not a field of the health response
    void data?.nope;
    // @ts-expect-error status is the literal 'ok', not a number
    const n: number | undefined = data?.status;
    void n;
    // @ts-expect-error unknown path
    void client.GET('/nope');
    expect(true).toBe(true);
  });
});
