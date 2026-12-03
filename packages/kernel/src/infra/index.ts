// `@kizuna/kernel/db`: server-only transaction helpers (W05-3 Q4a). Uses `pg` types only; never
// re-exported from the main entry, and banned from contracts and apps/web by dependency-cruiser.
export { withUserTx } from './user-tx.js';
export type { UserTx, UserScope } from './user-tx.js';
export { withMaintenanceTx, MAINTENANCE_ROLE } from './maintenance-tx.js';
export type { MaintenanceTx } from './maintenance-tx.js';
export type { TxQuery } from './tx.js';
