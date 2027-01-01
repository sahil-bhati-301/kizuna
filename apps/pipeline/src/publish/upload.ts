/**
 * Release upload (W06-7): pushes a published release directory to object storage under
 * `releases/<semver>/`. Pure apart from the injected S3 port, so tests use the in-memory fake.
 */
import { createHash } from 'node:crypto';
import { WEB_INDEX_PATH } from './web-index.ts';

export interface PutObjectInput {
  readonly key: string;
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly cacheControl: string;
  /** sha256 hex of `body`, stored as object metadata so a later run can skip the object. */
  readonly sha256: string;
}

/** The small slice of S3 that upload needs. */
export interface ObjectStore {
  /** The stored sha256 metadata of `key`, or null if the object is absent. */
  head(key: string): Promise<{ readonly sha256: string | null } | null>;
  put(input: PutObjectInput): Promise<void>;
}

export const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
export const MANIFEST_CACHE = 'public, max-age=60';

export interface UploadFile {
  /** Path relative to the release directory, e.g. `kanji/abc.json`. */
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface UploadResult {
  readonly uploaded: readonly string[];
  readonly skipped: readonly string[];
}

const TYPES: Readonly<Record<string, string>> = {
  json: 'application/json',
  svg: 'image/svg+xml',
  gz: 'application/gzip',
};

export function contentTypeFor(path: string): string {
  return TYPES[path.slice(path.lastIndexOf('.') + 1)] ?? 'application/octet-stream';
}

/** Manifest paths must stay inside the release directory. */
export function assertSafePath(path: string): void {
  if (
    path === '' ||
    path.startsWith('/') ||
    /^[A-Za-z]:/.test(path) ||
    path.includes('\\') ||
    path.split('/').includes('..')
  )
    throw new Error(`unsafe path in manifest: ${path}`);
}

export function objectKey(semver: string, path: string): string {
  assertSafePath(path);
  if (!/^\d+\.\d+\.\d+$/.test(semver)) throw new Error(`not a semver: ${semver}`);
  return `releases/${semver}/${path}`;
}

/** Files that name others, in upload order. Their own names carry no hash. */
const INDEXES: readonly string[] = [WEB_INDEX_PATH, 'manifest.json'];

/** Chunks are content-hashed and never change; the indexes keep a short cache. */
export function cacheControlFor(path: string): string {
  return INDEXES.includes(path) ? MANIFEST_CACHE : IMMUTABLE_CACHE;
}

/** Uploads `files`, the indexes last so a reader never sees one whose chunks are missing. */
export async function uploadRelease(
  store: ObjectStore,
  semver: string,
  files: readonly UploadFile[],
): Promise<UploadResult> {
  const ordered = [...files].sort((a, b) => INDEXES.indexOf(a.path) - INDEXES.indexOf(b.path));
  const uploaded: string[] = [];
  const skipped: string[] = [];
  for (const f of ordered) {
    const key = objectKey(semver, f.path);
    const sha256 = createHash('sha256').update(f.bytes).digest('hex');
    const existing = await store.head(key);
    if (existing?.sha256 === sha256) {
      skipped.push(key);
      continue;
    }
    await store.put({
      key,
      body: f.bytes,
      contentType: contentTypeFor(f.path),
      cacheControl: cacheControlFor(f.path),
      sha256,
    });
    uploaded.push(key);
  }
  return { uploaded, skipped };
}

/** In-memory fake for unit tests. */
export class MemoryObjectStore implements ObjectStore {
  readonly objects = new Map<string, PutObjectInput>();
  async head(key: string): Promise<{ sha256: string | null } | null> {
    const o = this.objects.get(key);
    return o ? { sha256: o.sha256 } : null;
  }
  async put(input: PutObjectInput): Promise<void> {
    this.objects.set(input.key, input);
  }
}
