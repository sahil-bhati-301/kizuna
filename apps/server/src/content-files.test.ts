// W10-4 AC 2 and 3: where the kanji files are, and that only development serves them.
import { PROBLEM_CONTENT_TYPE, contentReleaseSchema } from '@kizuna/contracts';
import { buildReleaseIndex, type ReleaseIndex } from '@kizuna/content';
import { createFakeClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import type { AuthService } from './auth/index.js';
import type { ContentFilesConfig } from './content-files.js';
import { createLogger } from './logger.js';

const KANJI = 'kanji/65e5.0123456789abcdef.json';
const index: ReleaseIndex = buildReleaseIndex(
  { semver: '1.2.3', contentSha256: '0'.repeat(64) },
  {
    radical: [],
    kanji: [],
    component: [],
    kanjiComponent: [],
    reading: [],
    word: [],
    wordKanji: [],
    relation: [],
    featureTag: [],
    itemKeyword: [],
    idRedirect: [],
  },
);
const auth: AuthService = {
  handle: () => Promise.reject(new Error('unused')),
  sessionUser: (request) => {
    const id = request.headers['x-test-user'];
    return Promise.resolve(typeof id === 'string' ? { userId: id, tz: 'UTC' } : null);
  },
};

describe('content files', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kizuna-files-'));
    await mkdir(join(dir, '1.2.3/kanji'), { recursive: true });
    await writeFile(join(dir, '1.2.3/web-index.json'), '{"format":1}');
    await writeFile(join(dir, '1.2.3', KANJI), '{"kanji":{}}');
    await writeFile(join(dir, '1.2.3/report.json'), 'private');
    await writeFile(join(dir, 'secret.json'), 'private');
  });
  afterAll(() => rm(dir, { recursive: true }));

  const app = (config: ContentFilesConfig, content: ReleaseIndex | null = index) => {
    const clock = createFakeClock(new Date('2026-12-31T00:00:00Z'));
    return buildApp({
      config: { LOG_HASH_KEY: 'test-hash-key-0123456789', ...config },
      clock,
      newId: createIdGenerator({ clock, rng: createSeededRng(3) }),
      logger: createLogger({ LOG_LEVEL: 'silent', NODE_ENV: 'test' }),
      pool: {} as Pool,
      auth,
      content: () => content ?? undefined,
    }).app;
  };
  const release = (config: ContentFilesConfig, content?: ReleaseIndex | null) =>
    app(config, content).inject({
      url: '/v1/content/release',
      headers: { 'x-test-user': '0193e000-0000-7000-8000-00000000000a' },
    });

  it('gives the version and the address on the content network', async () => {
    for (const base of ['https://cdn.kizuna.test', 'https://cdn.kizuna.test/']) {
      const res = await release({ NODE_ENV: 'production', CONTENT_BASE_URL: base });
      expect(res.statusCode).toBe(200);
      expect(contentReleaseSchema.parse(res.json())).toEqual({
        semver: '1.2.3',
        indexUrl: 'https://cdn.kizuna.test/releases/1.2.3/web-index.json',
      });
    }
  });

  it('needs a signed-in learner', async () => {
    const res = await app({ CONTENT_BASE_URL: 'https://cdn.kizuna.test' }).inject({
      url: '/v1/content/release',
    });
    expect(res.statusCode).toBe(401);
  });

  it('answers 503 as problem+json when no files are published or no release is loaded', async () => {
    const local = { NODE_ENV: 'development', CONTENT_FILES_DIR: dir } as const;
    const unpublished = [
      await release({ NODE_ENV: 'production' }),
      await release({ NODE_ENV: 'production', CONTENT_FILES_DIR: dir }),
      await release({ ...local, CONTENT_FILES_DIR: join(dir, 'nothing') }),
      await release(local, null),
    ];
    expect(unpublished.map((r) => r.statusCode)).toEqual([503, 503, 503, 503]);
    for (const res of unpublished)
      expect(res.headers['content-type']).toContain(PROBLEM_CONTENT_TYPE);
  });

  it('serves the files in development, and nothing else in the folder', async () => {
    const dev = app({ NODE_ENV: 'development', CONTENT_FILES_DIR: dir });
    const { indexUrl } = (await release({ NODE_ENV: 'development', CONTENT_FILES_DIR: dir })).json<{
      indexUrl: string;
    }>();
    expect(indexUrl).toBe('/api/dev/content/releases/1.2.3/web-index.json');
    const get = (path: string) => dev.inject({ url: `/dev/content/releases/${path}` });

    const found = await get('1.2.3/web-index.json');
    expect([found.statusCode, found.body]).toEqual([200, '{"format":1}']);
    expect(found.headers['cache-control']).toBe('no-cache');
    const kanji = await get(`1.2.3/${KANJI}`);
    expect(kanji.headers['content-type']).toContain('application/json');
    expect(kanji.headers['cache-control']).toContain('immutable');
    for (const path of [
      '1.2.3/report.json',
      '1.2.3/kanji/65e5.ffffffffffffffff.json',
      '1.2.3/../secret.json',
      '1.2.3/..%2Fsecret.json',
      '1.2.3/kanji%2F..%2F..%2Fsecret.json',
      '..%2F1.2.3/web-index.json',
    ])
      expect((await get(path)).statusCode, path).toBe(404);
  });

  it('serves no files outside development, also when a folder is set', async () => {
    for (const NODE_ENV of ['production', 'test'] as const) {
      const res = await app({ NODE_ENV, CONTENT_FILES_DIR: dir }).inject({
        url: '/dev/content/releases/1.2.3/web-index.json',
      });
      expect(res.statusCode).toBe(404);
    }
  });
});
