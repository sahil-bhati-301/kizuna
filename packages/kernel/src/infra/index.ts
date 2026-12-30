// `@kizuna/kernel/db`: server-only transaction helpers (W05-3 Q4a). Uses `pg` types only; never
// re-exported from the main entry, and banned from contracts and apps/web by dependency-cruiser.
export { withUserTx } from './user-tx.js';
export type { UserTx, UserScope } from './user-tx.js';
export { withMaintenanceTx, MAINTENANCE_ROLE } from './maintenance-tx.js';
export type { MaintenanceTx } from './maintenance-tx.js';
export type { TxQuery } from './tx.js';
// W05-4: outbox, relay, handler dedup and post-commit dispatch.
export { appendToOutbox, toEnvelope, fromEnvelope } from './outbox.js';
export type { EventEnvelope } from './outbox.js';
export { relayOnce } from './relay.js';
export type { RelayOptions } from './relay.js';
export { defineHandler, queueName, deadLetterQueueName, RETRY_POLICY } from './handlers.js';
export type { EventHandler, HandlerFn, HandlerTx, HandleResult, RetryPolicy } from './handlers.js';
export { createDispatcher, runCommand } from './dispatch.js';
export type { CommandDeps, Dispatcher, DispatcherOptions, Emit } from './dispatch.js';
// W07-1: the engine-version set that review events point to.
export { getOrCreateEngineVersionSet } from './engine-version.js';
