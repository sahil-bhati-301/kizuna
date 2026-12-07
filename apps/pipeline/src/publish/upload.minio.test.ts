import { GetObjectCommand, CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { MinioContainer } from '@testcontainers/minio';
import type { StartedMinioContainer } from '@testcontainers/minio';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createS3Store } from './s3-store.ts';
import { uploadRelease } from './upload.ts';

let minio: StartedMinioContainer | undefined;
beforeAll(async () => {
  try {
    minio = await new MinioContainer('minio/minio:RELEASE.2025-04-22T22-12-26Z').start();
  } catch (e) {
    // Local sessions behind a proxy may not reach Docker Hub; CI must not skip.
    if (process.env.CI) throw e;
    console.warn('MinIO image unavailable, skipping:', (e as Error).message);
  }
}, 120_000);
afterAll(async () => {
  await minio?.stop();
});

it('uploads to an S3-compatible store with cache headers and skips on a rerun', async (ctx) => {
  if (!minio) return ctx.skip();
  const cfg = {
    endpoint: minio.getConnectionUrl(),
    bucket: 'releases-test',
    accessKeyId: minio.getUsername(),
    secretAccessKey: minio.getPassword(),
  };
  const admin = new S3Client({
    endpoint: cfg.endpoint,
    region: 'auto',
    forcePathStyle: true,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  });
  await admin.send(new CreateBucketCommand({ Bucket: cfg.bucket }));
  const store = createS3Store(cfg);
  const files = [
    { path: 'manifest.json', bytes: new TextEncoder().encode('{"semver":"0.1.1"}') },
    { path: 'kanji/a.json', bytes: new TextEncoder().encode('[1]') },
  ];
  const first = await uploadRelease(store, '0.1.1', files);
  expect(first.uploaded).toHaveLength(2);
  const second = await uploadRelease(store, '0.1.1', files);
  expect(second.skipped).toHaveLength(2);
  const obj = await admin.send(
    new GetObjectCommand({ Bucket: cfg.bucket, Key: 'releases/0.1.1/kanji/a.json' }),
  );
  expect(obj.CacheControl).toBe('public, max-age=31536000, immutable');
  const man = await admin.send(
    new GetObjectCommand({ Bucket: cfg.bucket, Key: 'releases/0.1.1/manifest.json' }),
  );
  expect(man.CacheControl).toBe('public, max-age=60');
}, 120_000);
