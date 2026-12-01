/**
 * Release load (W03-5 AC 3, Q1 a): replaces the `content` rows with one release in a single
 * transaction and records it in `content_release`. A failure rolls everything back; loading the
 * same release again changes nothing.
 */
import { RELEASE_TABLES } from './tables.ts';
import type { Release } from './build.ts';
import { contentSha256 } from './serialise.ts';

/** The part of `pg.Pool` the load needs. */
export interface Pool {
  connect(): Promise<Client>;
}
export interface Client {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  release(): void;
}

export type LoadOutcome = 'loaded' | 'unchanged';

export class ReleaseConflictError extends Error {}

const CHUNK = 5000;
const RELEASE_PROVENANCE = ['kizuna-pipeline', 'release-build@1', 'CC BY-SA 4.0'] as const;

async function insertTable(client: Client, name: string, rows: readonly unknown[]): Promise<void> {
  const spec = RELEASE_TABLES.find((t) => t.name === name)!;
  const columns = spec.columns.filter((c) => c.db !== false);
  const list = columns.map((c) => `"${c.col}"`).join(', ');
  const sql = `INSERT INTO content."${name}" (${list}) SELECT ${columns.map((c) => `x."${c.key}"`).join(', ')} FROM jsonb_to_recordset($1::jsonb) AS x(${columns
    .map((c) => `"${c.key}" ${c.pg}`)
    .join(', ')})`;
  for (let i = 0; i < rows.length; i += CHUNK)
    await client.query(sql, [JSON.stringify(rows.slice(i, i + CHUNK))]);
}

/**
 * Loads `release`. Same semver and same content: no-op. Same semver, different content: refuses
 * (content_release rows are immutable, so a changed release needs a new semver).
 */
export async function loadRelease(pool: Pool, release: Release): Promise<LoadOutcome> {
  const hash = contentSha256(release);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE content.content_release IN SHARE ROW EXCLUSIVE MODE');
    const existing = await client.query(
      'SELECT source_manifest FROM content.content_release WHERE semver = $1',
      [release.manifest.semver],
    );
    if (existing.rows.length > 0) {
      const old = (existing.rows[0]!.source_manifest as { contentSha256?: string }).contentSha256;
      await client.query('ROLLBACK');
      if (old === hash) return 'unchanged';
      throw new ReleaseConflictError(
        `release ${release.manifest.semver} is already loaded with different content; bump the semver`,
      );
    }
    // Plain DELETEs rely on no foreign keys from other schemas into content: true until learner
    // data lands (redirects for later reloads are in the backlog).
    for (const spec of [...RELEASE_TABLES].reverse())
      await client.query(`DELETE FROM content."${spec.name}"`);
    for (const spec of RELEASE_TABLES)
      await insertTable(client, spec.name, release.tables[spec.name] ?? []);
    await client.query('UPDATE content.content_release SET is_current = false WHERE is_current');
    await client.query(
      'INSERT INTO content.content_release (semver, source_manifest, is_current, source, source_version, license) VALUES ($1, $2::jsonb, true, $3, $4, $5)',
      [
        release.manifest.semver,
        JSON.stringify({ ...release.manifest, contentSha256: hash }),
        ...RELEASE_PROVENANCE,
      ],
    );
    await client.query('COMMIT');
    return 'loaded';
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
