import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createS3Store } from './s3-store.ts';
import { uploadRelease } from './upload.ts';

/** Minimal path-style S3 stub: HEAD and PUT on /<bucket>/<key>, keeping headers. */
interface Stored {
  readonly body: Buffer;
  readonly headers: Record<string, string>;
}
const objects = new Map<string, Stored>();
const requests: string[] = [];
let server: Server;
let endpoint = '';

const KEPT = ['content-type', 'cache-control'];

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = decodeURIComponent((req.url ?? '').split('?')[0] ?? '');
  requests.push(`${req.method} ${path}`);
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (req.method === 'PUT') {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string' && (KEPT.includes(k) || k.startsWith('x-amz-meta-')))
        headers[k] = v;
    }
    objects.set(path, { body: Buffer.concat(chunks), headers });
    res.writeHead(200, { ETag: '"stub"' }).end();
    return;
  }
  if (req.method === 'HEAD') {
    const obj = objects.get(path);
    if (!obj) {
      res.writeHead(404).end();
      return;
    }
    res
      .writeHead(200, { ...obj.headers, 'Content-Length': String(obj.body.length), ETag: '"stub"' })
      .end();
    return;
  }
  res.writeHead(405).end();
}

beforeAll(async () => {
  server = createServer((req, res) => {
    handle(req, res).catch(() => res.writeHead(500).end());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

it('uploads through the S3 adapter with cache headers and sha256 metadata, and skips on a rerun', async () => {
  const store = createS3Store({
    endpoint,
    bucket: 'releases-test',
    accessKeyId: 'test',
    secretAccessKey: 'test',
  });
  const files = [
    { path: 'manifest.json', bytes: new TextEncoder().encode('{"semver":"0.1.1"}') },
    { path: 'kanji/a.json', bytes: new TextEncoder().encode('[1]') },
  ];
  const first = await uploadRelease(store, '0.1.1', files);
  expect(first.uploaded).toHaveLength(2);

  const chunk = objects.get('/releases-test/releases/0.1.1/kanji/a.json');
  expect(chunk?.body.toString()).toBe('[1]');
  expect(chunk?.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  expect(chunk?.headers['x-amz-meta-sha256']).toMatch(/^[0-9a-f]{64}$/);
  const manifest = objects.get('/releases-test/releases/0.1.1/manifest.json');
  expect(manifest?.headers['cache-control']).toBe('public, max-age=60');
  const puts = requests.filter((r) => r.startsWith('PUT'));
  expect(puts.at(-1)).toBe('PUT /releases-test/releases/0.1.1/manifest.json');

  const second = await uploadRelease(store, '0.1.1', files);
  expect(second.skipped).toHaveLength(2);
  expect(requests.filter((r) => r.startsWith('PUT'))).toHaveLength(2);
});

it('reports a missing object as absent', async () => {
  const store = createS3Store({
    endpoint,
    bucket: 'releases-test',
    accessKeyId: 'test',
    secretAccessKey: 'test',
  });
  expect(await store.head('releases/9.9.9/none.json')).toBeNull();
});
