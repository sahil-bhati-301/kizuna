import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

/** The query surface a transaction handle exposes: parameterised SQL only. */
export interface TxQuery {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>>;
}

/** Wraps a client so callers see only `query`, never `release` or the raw client. */
export function queryOnly(client: PoolClient): TxQuery {
  return {
    query: <R extends QueryResultRow>(text: string, values?: readonly unknown[]) =>
      client.query<R>(text, values as unknown[] | undefined),
  };
}

/**
 * Runs `prepare` then `fn` in one transaction on a pooled client. Commits on success; on any
 * error rolls back and rethrows. A client whose BEGIN or ROLLBACK fails is destroyed, not reused.
 */
export async function inTransaction<T>(
  pool: Pool,
  prepare: (client: PoolClient) => Promise<void>,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    try {
      await client.query('BEGIN');
    } catch (error) {
      broken = error instanceof Error ? error : new Error(String(error));
      throw error;
    }
    try {
      await prepare(client);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
      });
      throw error;
    }
  } finally {
    client.release(broken);
  }
}
