import { createHash } from 'node:crypto';
import type { ExerciseSpec } from '@kizuna/contracts';
import type { TxQuery } from '@kizuna/kernel/db';
import { canonicalJson } from '../domain/exercises/canonical-json.js';

/** SHA-256 over the canonical JSON: the key of `drills.exercise_spec`. */
export const hashSpec = (spec: ExerciseSpec): Uint8Array =>
  createHash('sha256').update(canonicalJson(spec)).digest();

/**
 * Stores the specs that are not stored yet and returns every hash, in the order given. The table
 * is shared by all learners, so any transaction will do. Rows go in in hash order: two sessions
 * storing the same specs wait for each other, never in a circle. Call it once per transaction,
 * because a second call starts the order again.
 */
export async function putSpecs(tx: TxQuery, specs: readonly ExerciseSpec[]): Promise<Uint8Array[]> {
  const hashes = specs.map(hashSpec);
  if (specs.length === 0) return hashes;
  await tx.query(
    `INSERT INTO drills.exercise_spec (hash, exercise_type, spec)
     SELECT hash, exercise_type, spec
       FROM (SELECT DISTINCT ON (hash) decode(h, 'hex') AS hash, t AS exercise_type, s::jsonb AS spec
               FROM unnest($1::text[], $2::text[], $3::text[]) AS given (h, t, s)
              ORDER BY hash) AS ordered
      ORDER BY hash
     ON CONFLICT (hash) DO NOTHING`,
    [
      hashes.map((hash) => Buffer.from(hash).toString('hex')),
      specs.map((spec) => spec.type),
      specs.map(canonicalJson),
    ],
  );
  return hashes;
}
