import type { Pool } from 'pg';
import { inTransaction, queryOnly, type TxQuery } from './tx.js';

declare const maintenanceTxBrand: unique symbol;

/** The role that bypasses RLS (migration 0006_kernel_roles). */
export const MAINTENANCE_ROLE = 'kizuna_maint';

/** A transaction running as the maintenance role; RLS does not apply. Not a `UserTx`. */
export interface MaintenanceTx extends TxQuery {
  readonly [maintenanceTxBrand]: true;
}

/**
 * Runs `fn` as `kizuna_maint` (`SET LOCAL ROLE`, so the role ends with the transaction) and writes
 * a `kernel.audit_log` row (action `maintenance`, `meta.reason`) in the same transaction, so the
 * audit row exists exactly when the work commits. Only a connection whose login role was granted
 * `kizuna_maint` (the owner) can do this; from the app role it fails before any work runs.
 */
export function withMaintenanceTx<T>(
  pool: Pool,
  actor: string,
  reason: string,
  fn: (tx: MaintenanceTx) => Promise<T>,
): Promise<T> {
  return inTransaction(
    pool,
    async (client) => {
      await client.query(`SET LOCAL ROLE ${MAINTENANCE_ROLE}`);
      await client.query(
        `INSERT INTO kernel.audit_log (actor, action, meta) VALUES ($1, 'maintenance', jsonb_build_object('reason', $2::text))`,
        [actor, reason],
      );
    },
    (client) => fn(queryOnly(client) as MaintenanceTx),
  );
}
