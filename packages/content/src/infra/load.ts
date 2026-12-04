import { buildReleaseIndex } from '../runtime/build.js';
import type { ReleaseIndex, ReleaseRows } from '../runtime/types.js';

/** The part of `pg.Pool` the loader needs. */
export interface IndexPool {
  connect(): Promise<IndexClient>;
}
export interface IndexClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  release(): void;
}

export class NoCurrentReleaseError extends Error {
  constructor() {
    super('content.content_release has no row marked current');
    this.name = 'NoCurrentReleaseError';
  }
}

const PROVENANCE = new Set(['source', 'source_version', 'license']);
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

const TABLES: readonly (readonly [keyof ReleaseRows, string])[] = [
  ['radical', 'radical'],
  ['kanji', 'kanji'],
  ['component', 'component'],
  ['kanjiComponent', 'kanji_component'],
  ['reading', 'reading'],
  ['word', 'word'],
  ['wordKanji', 'word_kanji'],
  ['relation', 'relation'],
  ['featureTag', 'feature_tag'],
  ['itemKeyword', 'item_keyword'],
  ['idRedirect', 'id_redirect'],
];

function mapRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  if (rows.length === 0) return rows;
  const keys = Object.keys(rows[0]!)
    .filter((k) => !PROVENANCE.has(k))
    .map((k) => [k, camel(k)] as const);
  return rows.map((r) => {
    const o: Record<string, unknown> = {};
    for (const [from, to] of keys) o[to] = r[from];
    return o;
  });
}

/**
 * Loads the current release into an immutable in-memory index in one read-only transaction (W05-5
 * Q1 a: all tables except `sentence` and `mnemonic`; Q2 a: once per process). Throws
 * `NoCurrentReleaseError` when no release is current.
 */
export async function loadReleaseIndex(pool: IndexPool): Promise<ReleaseIndex> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY ISOLATION LEVEL REPEATABLE READ');
    const cur = await client.query(
      'SELECT semver, source_manifest FROM content.content_release WHERE is_current',
    );
    const row = cur.rows[0];
    if (!row) throw new NoCurrentReleaseError();
    const manifest = row.source_manifest as { contentSha256?: string };
    const rows: Record<string, unknown> = {};
    for (const [key, table] of TABLES)
      rows[key] = mapRows((await client.query(`SELECT * FROM content."${table}"`)).rows);
    await client.query('COMMIT');
    return buildReleaseIndex(
      { semver: String(row.semver), contentSha256: manifest.contentSha256 ?? '' },
      rows as unknown as ReleaseRows,
    );
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
