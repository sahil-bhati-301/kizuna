/** `review:apply` (W03-3 AC 3): accepted review decisions become overrides. Pure; review/ does the I/O. */
import type { Decision, ReviewItem } from '../crosscheck/index.ts';

export interface DecisionOverride {
  readonly id: string;
  readonly target: { readonly table: string; readonly key: Record<string, unknown> };
  readonly op: 'set';
  readonly field: string;
  readonly value?: unknown;
  readonly add?: unknown;
  readonly remove?: unknown;
  readonly reason: string;
  readonly author: string;
  readonly evidence?: Readonly<Record<string, unknown>>;
}

export interface FromDecisions {
  readonly overrides: readonly DecisionOverride[];
  /** Accepted decisions that could not become overrides, with the reason. Reported, never dropped silently. */
  readonly skipped: readonly string[];
}

/** `items` is the full queue (no decisions removed); each accepted decision uses its item's suggestion. */
export function overridesFromDecisions(
  decisions: readonly Decision[],
  items: readonly ReviewItem[],
): FromDecisions {
  const byId = new Map(items.map((i) => [i.id, i]));
  const overrides: DecisionOverride[] = [];
  const skipped: string[] = [];
  for (const d of decisions) {
    if (d.decision !== 'accept') continue;
    const item = byId.get(d.id);
    const s = item?.suggested;
    if (!item) skipped.push(`${d.id}: no such queue item any more (stale decision)`);
    else if (!s)
      skipped.push(`${d.id}: the sources give no suggestion; write the override by hand`);
    else {
      const common = {
        id: d.id,
        op: 'set' as const,
        field: String(s.field),
        reason: d.reason,
        author: d.author,
        ...(d.evidence ? { evidence: d.evidence } : {}),
      };
      if (s.field === 'strokes')
        overrides.push({
          ...common,
          target: { table: 'kanji', key: { literal: item.kanji } },
          value: s.value,
        });
      else if (s.field === 'components' && ('add' in s || 'remove' in s))
        overrides.push({
          ...common,
          target: { table: 'kradfile', key: { literal: item.kanji } },
          ...('add' in s
            ? { add: { component: s.add, radical: null } }
            : { remove: { component: s.remove } }),
        });
      else skipped.push(`${d.id}: unsupported suggestion on "${String(s.field)}"`);
    }
  }
  return { overrides, skipped };
}
