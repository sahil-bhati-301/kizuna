/** Canonical release.json.gz (W03-5 AC 1, 4): fixed key order, one row per line, sorted rows. */
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { RELEASE_TABLES } from './tables.ts';
import type { Row } from './tables.ts';
import type { Release } from './build.ts';

/** The tables as canonical JSON text; its sha256 identifies the content (stored by the load). */
export function tablesJson(release: Release): string {
  const parts = RELEASE_TABLES.map((spec) => {
    const rows = release.tables[spec.name] ?? [];
    return `${JSON.stringify(spec.name)}:[${rows.map((r) => `\n${JSON.stringify(r)}`).join(',')}${rows.length > 0 ? '\n' : ''}]`;
  });
  return `{${parts.join(',')}}`;
}

export function contentSha256(release: Release): string {
  return createHash('sha256').update(tablesJson(release)).digest('hex');
}

export function releaseJson(release: Release): string {
  return `{"manifest":${JSON.stringify(release.manifest)},"tables":${tablesJson(release)}}\n`;
}

/** zlib writes no timestamp, so the same release always gives the same bytes. */
export function releaseGz(release: Release): Buffer {
  return gzipSync(Buffer.from(releaseJson(release)), { level: 9 });
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function parseReleaseGz(bytes: Uint8Array): Release {
  const doc = JSON.parse(gunzipSync(bytes).toString('utf8')) as {
    manifest: Release['manifest'];
    tables: Record<string, Row[]>;
  };
  return { manifest: doc.manifest, tables: doc.tables };
}

/** Row counts per table, then the stage reports: the same for the same release. */
export function summaryText(release: Release, reportLines: readonly string[]): string {
  const counts = RELEASE_TABLES.map(
    (spec) => `${spec.name}: ${(release.tables[spec.name] ?? []).length}`,
  );
  return `${[
    `release ${release.manifest.semver}`,
    `engines: ${Object.values(release.manifest.engines).join(', ')}`,
    'row counts per table',
    ...counts.map((l) => `  ${l}`),
    ...reportLines,
  ].join('\n')}\n`;
}
