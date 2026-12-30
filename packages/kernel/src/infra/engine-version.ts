import type { TxQuery } from './tx.js';

/**
 * The ID of the `kernel.engine_version_set` row for these component versions, created on first use
 * (platform §7.5). Key order does not matter (jsonb equality). Safe when two transactions call it
 * at once: the loser's insert waits for the winner and the next statement reads the winner's row.
 * The app role has SELECT and INSERT only, so there is no DO UPDATE. READ COMMITTED only.
 */
export async function getOrCreateEngineVersionSet(
  tx: TxQuery,
  versions: Readonly<Record<string, string>>,
): Promise<string> {
  const json = JSON.stringify(versions);
  const inserted = await tx.query<{ id: string }>(
    `INSERT INTO kernel.engine_version_set (versions) VALUES ($1::jsonb)
     ON CONFLICT (versions) DO NOTHING RETURNING id`,
    [json],
  );
  if (inserted.rows[0]) return inserted.rows[0].id;
  const { rows } = await tx.query<{ id: string }>(
    'SELECT id FROM kernel.engine_version_set WHERE versions = $1::jsonb',
    [json],
  );
  return rows[0]!.id;
}
