/** W03-3 property (owner: strict stale, Q2): the same input and overrides give the same output. */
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

describe('applyOverrides is deterministic', () => {
  it('two runs on the same input give the same output (or the same error)', () => {
    fc.assert(
      fc.property(fc.subarray(LITERALS), fc.array(entry, { maxLength: 8 }), (present, specs) => {
        const tables: Tables = {
          kanji: present.map((literal) => ({ literal, strokes: 1, ...P })),
          kradfile: present.map((literal) => ({ literal, components: [], ...P })),
        };
        const full = { codepoint: 1, radicalNumber: 1, isJoyo: true, meanings: [] };
        const raw = specs.map((s, i) => {
          const base = { id: `o${i}`, reason: 'r', author: 'a' };
          const k = { table: 'kanji', key: { literal: s.lit } };
          const kr = { table: 'kradfile', key: { literal: s.lit } };
          switch (s.kind) {
            case 'value':
              return { ...base, target: k, op: 'set', field: 'strokes', value: s.n };
            case 'remove':
              return { ...base, target: k, op: 'remove' };
            case 'add-row':
              return {
                ...base,
                target: k,
                op: 'add',
                row: { literal: s.lit, strokes: s.n, ...full, ...P },
              };
            case 'list-add':
              return { ...base, target: kr, op: 'set', field: 'components', add: `c${s.n}` };
            default:
              return { ...base, target: kr, op: 'set', field: 'components', remove: `c${s.n}` };
          }
        });
        const overrides = validateOverrideDocument({ overrides: raw }, 'p.yaml');
        const run = () => {
          try {
            return JSON.stringify(applyOverrides(tables, overrides));
          } catch (e) {
            return String(e);
          }
        };
        expect(run()).toBe(run());
      }),
      { numRuns: 200 },
    );
  });
});
