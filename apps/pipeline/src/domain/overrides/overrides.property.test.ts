/** W03-3 test plan, property: apply(apply(rows)) = apply(rows). */
import fc from 'fast-check';
import { describe, it, expect } from 'vitest';
import { applyOverrides, validateOverrideDocument } from './index.ts';
import type { Tables } from './index.ts';

const P = { source: 's', sourceVersion: 'v', license: 'l' };
const LITERALS = ['一', '二', '三', '四', '五'];

const entry = fc.record({
  lit: fc.constantFrom(...LITERALS),
  kind: fc.constantFrom('value', 'remove', 'add-row', 'list-add', 'list-remove'),
  n: fc.integer({ min: 1, max: 20 }),
});

describe('applyOverrides is idempotent', () => {
  it('apply(apply(rows)) equals apply(rows)', () => {
    fc.assert(
      fc.property(fc.subarray(LITERALS), fc.array(entry, { maxLength: 8 }), (present, allSpecs) => {
        // A `set` on a row another override removes is a stale override on the second run: excluded.
        const setOn = new Set(allSpecs.filter((s) => s.kind === 'value').map((s) => s.lit));
        const specs = allSpecs.filter((s) => !(s.kind === 'remove' && setOn.has(s.lit)));
        const tables: Tables = {
          kanji: present.map((literal) => ({ literal, strokes: 1, ...P })),
          kradfile: present.map((literal) => ({ literal, components: [], ...P })),
        };
        const raw = specs.map((s, i) => {
          const base = { id: `o${i}`, reason: 'r', author: 'a' };
          switch (s.kind) {
            case 'value':
              return {
                ...base,
                target: { table: 'kanji', key: { literal: s.lit } },
                op: 'set',
                field: 'strokes',
                value: s.n,
              };
            case 'remove':
              return { ...base, target: { table: 'kanji', key: { literal: s.lit } }, op: 'remove' };
            case 'add-row':
              return {
                ...base,
                target: { table: 'kanji', key: { literal: s.lit } },
                op: 'add',
                row: { literal: s.lit, strokes: s.n, ...P },
              };
            case 'list-add':
              return {
                ...base,
                target: { table: 'kradfile', key: { literal: s.lit } },
                op: 'set',
                field: 'components',
                add: `c${s.n}`,
              };
            default:
              return {
                ...base,
                target: { table: 'kradfile', key: { literal: s.lit } },
                op: 'set',
                field: 'components',
                remove: `c${s.n}`,
              };
          }
        });
        const overrides = validateOverrideDocument({ overrides: raw }, 'p.yaml');
        let once;
        try {
          once = applyOverrides(tables, overrides).tables;
        } catch {
          return; // stale or conflicting input: no output to compare
        }
        expect(applyOverrides(once, overrides).tables).toEqual(once);
      }),
      { numRuns: 200 },
    );
  });
});
