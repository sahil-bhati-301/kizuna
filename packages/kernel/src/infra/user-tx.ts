import type { Pool } from 'pg';
import { inTransaction, queryOnly, type TxQuery } from './tx.js';

declare const userTxBrand: unique symbol;

/**
 * A transaction scoped to one user: `app.user_id` is set with `SET LOCAL`, so RLS applies.
 * Branded: only `withUserTx` makes one, so repository functions for user-owned tables that take
 * a `UserTx` cannot be called with a pool, a client or a look-alike (account §7.4).
 */
export interface UserTx extends TxQuery {
  readonly [userTxBrand]: true;
}

/** The part of the request context a user-scoped transaction needs. */
export interface UserScope {
  readonly userId: string;
}

/**
 * Opens a transaction, runs `set_config('app.user_id', ctx.userId, true)` (the parameterised form
 * of `SET LOCAL`) and passes `fn` a `UserTx`. Commits when `fn` resolves; rolls back and rethrows
 * when it throws. The setting ends with the transaction, so a reused connection has none.
 */
export function withUserTx<T>(
  pool: Pool,
  ctx: UserScope,
  fn: (tx: UserTx) => Promise<T>,
): Promise<T> {
  return inTransaction(
    pool,
    async (client) => {
      await client.query("SELECT set_config('app.user_id', $1, true)", [ctx.userId]);
    },
    (client) => fn(queryOnly(client) as UserTx),
  );
}
