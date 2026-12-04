import { kyselyAdapter } from '@better-auth/kysely-adapter';
import { registerUser, type SignUpMethod } from '@kizuna/account';
import type { Clock } from '@kizuna/kernel';
import { withUserTx, type UserTx } from '@kizuna/kernel/db';
import type { BetterAuthOptions } from 'better-auth';
import type { DBAdapter, DBTransactionAdapter } from 'better-auth/adapters';
import { Kysely, PostgresDialect } from 'kysely';
import type { Pool } from 'pg';

/** Better Auth's tables live in the identity schema (W06-1 Q1a). */
export const AUTH_SCHEMA = 'identity';

export interface SignUpAdapterDeps {
  /** Logs in as `kizuna_auth` (Q2a, Q5a). */
  readonly pool: Pool;
  readonly clock: Clock;
  readonly newId: () => string;
  /** How the current request signs up; read when a user row is created. */
  readonly signUpMethod: () => SignUpMethod;
}

/**
 * Better Auth's database adapter (Kysely over the `kizuna_auth` pool), changed in one place:
 * creating a user also writes their settings and `UserRegistered` in the same transaction
 * (W06-1 AC3, Q5a).
 *
 * Every Better Auth transaction is a kernel `withUserTx` whose `app.user_id` is an ID reserved up
 * front; if the transaction creates a user, the user gets that ID, so RLS on user_settings
 * accepts the insert. A user created outside a transaction (magic-link sign-up) opens one. Kysely
 * runs on the transaction's client; a nested Kysely transaction becomes a savepoint.
 */
export function createSignUpAdapter(
  deps: SignUpAdapterDeps,
): (options: BetterAuthOptions) => DBAdapter<BetterAuthOptions> {
  return (options) => {
    const config = { type: 'postgres', transaction: true } as const;
    const base = kyselyAdapter(
      new Kysely({ dialect: new PostgresDialect({ pool: deps.pool }) }).withSchema(AUTH_SCHEMA),
      config,
    )(options);

    const transaction = <R>(cb: (trx: DBTransactionAdapter<BetterAuthOptions>) => Promise<R>) => {
      const reservedUserId = deps.newId();
      return withUserTx(deps.pool, { userId: reservedUserId }, (tx) => {
        const inner = kyselyAdapter(kyselyOver(tx).withSchema(AUTH_SCHEMA), config)(options);
        return cb(inTransaction(inner, tx, reservedUserId, deps));
      });
    };

    const adapter: DBAdapter<BetterAuthOptions> = {
      ...base,
      transaction,
      create: (args) =>
        args.model === 'user' ? transaction((trx) => trx.create(args)) : base.create(args),
    };
    return adapter;
  };
}

/** The adapter inside one sign-up-capable transaction. */
function inTransaction(
  inner: DBAdapter<BetterAuthOptions>,
  tx: UserTx,
  reservedUserId: string,
  deps: SignUpAdapterDeps,
): DBTransactionAdapter<BetterAuthOptions> {
  let created = false;
  const { transaction: _nested, ...rest } = inner;
  void _nested;
  return {
    ...rest,
    create: async (args) => {
      if (args.model !== 'user') return inner.create(args);
      if (created) throw new Error('sign-up: one user per transaction');
      created = true;
      // `never` only satisfies create's caller-chosen return type; the row is Better Auth's user.
      const user = await inner.create<typeof args.data & { id: string }, never>({
        ...args,
        data: { ...args.data, id: reservedUserId },
        forceAllowId: true,
      });
      await registerUser(
        tx,
        { newId: deps.newId, clock: deps.clock },
        { userId: reservedUserId, method: deps.signUpMethod() },
      );
      return user;
    },
  };
}

/**
 * A Kysely instance whose every query runs on the transaction `tx`. Kysely's own transactions on
 * it become savepoints (begin, commit and rollback are rewritten), so Better Auth code that opens
 * one joins ours instead of committing it.
 */
type AnyKysely = Parameters<typeof kyselyAdapter>[0];

function kyselyOver(tx: UserTx): AnyKysely {
  let depth = 0;
  const query = async (text: string, values?: unknown[]) => {
    const command = text.trim().toLowerCase();
    if (command === 'begin' || command.startsWith('start transaction')) {
      depth += 1;
      return tx.query(`SAVEPOINT kizuna_nested_${depth}`);
    }
    if (command === 'commit') {
      const result = await tx.query(`RELEASE SAVEPOINT kizuna_nested_${depth}`);
      depth -= 1;
      return result;
    }
    if (command === 'rollback') {
      await tx.query(`ROLLBACK TO SAVEPOINT kizuna_nested_${depth}`);
      const result = await tx.query(`RELEASE SAVEPOINT kizuna_nested_${depth}`);
      depth -= 1;
      return result;
    }
    return tx.query(text, values);
  };
  const client = { query, release: () => undefined };
  const pool = { connect: async () => client, end: async () => undefined };
  return new Kysely({ dialect: new PostgresDialect({ pool: pool as never }) }) as AnyKysely;
}
