/** Provenance from the sources lock (W03-3 AC 4): source id, pinned version and licence of a lock entry. */
import type { Provenance } from '../domain/kanjidic/index.ts';
import type { SourceEntry } from '../sources/index.ts';

/** Throws if the source is not pinned, or a field is empty. */
export function provenanceFor(entries: readonly SourceEntry[], id: string): Provenance {
  const e = entries.find((s) => s.id === id);
  if (!e) throw new Error(`${id} is not pinned in content/sources.lock.yaml`);
  for (const [name, v] of [
    ['version', e.version],
    ['license', e.license],
  ] as const)
    if (v.trim() === '') throw new Error(`${id}: lock entry has an empty ${name}`);
  return { source: e.id, sourceVersion: e.version, license: e.license };
}
