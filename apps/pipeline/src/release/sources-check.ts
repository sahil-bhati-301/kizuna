/**
 * Sources check (W03-5 AC 2): every pinned file must match its sha256 in the lock before any
 * parsing. Covers fetched, transcribed, bundled and uploaded entries.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseBundled, parseLock, parseUploaded } from '../sources/index.ts';
import type { SourceEntry } from '../sources/index.ts';

export interface SourceRecord {
  readonly id: string;
  readonly version: string;
  readonly file: string;
  readonly sha256: string;
  readonly license: string;
}

export class SourceChecksumError extends Error {}

/** All pinned entries, ordered by id. `transcribed:` entries (Jōyō) are read as plain entries. */
export function allPins(lockText: string): SourceEntry[] {
  const doc = parse(lockText) as { transcribed?: SourceEntry[] } | null;
  const transcribed = (doc?.transcribed ?? []).map((e) => ({ ...e }));
  return [
    ...parseLock(lockText).sources,
    ...transcribed,
    ...parseBundled(lockText),
    ...parseUploaded(lockText),
  ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Where a pinned file lives: `joyo/…` sits beside the sources, everything else under `sources/`. */
export function pinPath(contentDir: string, entry: SourceEntry): string {
  return join(contentDir, entry.file.startsWith('joyo/') ? '' : 'sources', entry.file);
}

/** Hashes each file; throws naming the first file whose sha256 differs from the pin. */
export async function checkSources(
  contentDir: string,
  lockText: string,
  read: (path: string) => Promise<Uint8Array> = readFile,
): Promise<SourceRecord[]> {
  const records: SourceRecord[] = [];
  for (const entry of allPins(lockText)) {
    const path = pinPath(contentDir, entry);
    const actual = createHash('sha256')
      .update(await read(path))
      .digest('hex');
    if (actual !== entry.sha256)
      throw new SourceChecksumError(
        `${entry.file} (${entry.id}) does not match content/sources.lock.yaml: expected sha256 ${entry.sha256}, got ${actual}. No file was parsed.`,
      );
    records.push({
      id: entry.id,
      version: entry.version,
      file: entry.file,
      sha256: entry.sha256,
      license: entry.license,
    });
  }
  return records;
}
