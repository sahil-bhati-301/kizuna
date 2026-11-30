import { describe, expect, it } from 'vitest';
import {
  OverrideConflictError,
  ProvenanceError,
  StaleOverrideError,
  applyOverrides,
  assertProvenance,
  overrideSummaryLines,
  overridesFromDecisions,
  validateOverrideDocument,
  validateOverrideFiles,
} from './index.ts';
import type { Tables } from './index.ts';

const P = { source: 'kanjidic2', sourceVersion: '2026-331', license: 'CC BY-SA 4.0' };
const rows = (): Tables => ({
  kanji: [{ literal: '持', codepoint: 0x6301, strokes: 10, ...P }],
  kradfile: [
    {
      literal: '井',
      codepoint: 0x4e95,
      components: [
        { component: '一', radical: 1 },
        { component: '田', radical: null },
      ],
      ...P,
    },
  ],
});
const entry = (extra: Record<string, unknown> = {}) => ({
  id: 'o1',
  target: { table: 'kanji', key: { literal: '持' } },
  op: 'set',
  field: 'strokes',
  value: 9,
  reason: 'r',
  author: 'a',
  ...extra,
});
const load = (...entries: unknown[]) => validateOverrideDocument({ overrides: entries }, 'f.yaml');

describe('validation (AC 1)', () => {
  it('accepts a valid entry', () => {
    expect(load(entry())).toHaveLength(1);
  });
  it.each([
    ['reason', { reason: undefined }],
    ['author', { author: ' ' }],
  ])('rejects a missing %s, naming file and entry', (name, extra) => {
    expect(() => load(entry(extra))).toThrow(`f.yaml: entry o1 is missing "${name}"`);
  });
  it('rejects an unknown table', () => {
    expect(() => load(entry({ target: { table: 'nope', key: {} } }))).toThrow(
      /f\.yaml: entry o1 has an unknown table "nope"/,
    );
  });
  it('rejects an unknown field', () => {
    expect(() => load(entry({ field: 'nope' }))).toThrow(/entry o1 has an unknown field "nope"/);
  });
  it('rejects provenance and key fields', () => {
    expect(() => load(entry({ field: 'source', value: 'x' }))).toThrow(/not overridable/);
    expect(() => load(entry({ field: 'literal', value: 'x' }))).toThrow(/not overridable/);
  });
  it('rejects a wrong value type, a bad op and a bad key', () => {
    expect(() => load(entry({ value: 'nine' }))).toThrow(/invalid value/);
    expect(() => load(entry({ op: 'zap' }))).toThrow(/unknown operation/);
    expect(() => load(entry({ target: { table: 'kanji', key: {} } }))).toThrow(
      /key field "literal"/,
    );
    expect(() => load(entry({ field: 'strokes', add: 1, value: undefined }))).toThrow(/not a list/);
  });
  it('rejects an add row that disagrees with its key', () => {
    expect(() => load(entry({ op: 'add', row: { literal: '木' } }))).toThrow(
      /differs from its target key/,
    );
  });
  it('rejects a duplicate id within and across files', () => {
    expect(() =>
      validateOverrideFiles([{ name: 'f.yaml', doc: { overrides: [entry(), entry()] } }]),
    ).toThrow(/f\.yaml: entry o1 repeats an id/);
    expect(() =>
      validateOverrideFiles([
        { name: 'a.yaml', doc: { overrides: [entry()] } },
        { name: 'b.yaml', doc: { overrides: [entry()] } },
      ]),
    ).toThrow(/b\.yaml: entry o1 repeats an id already used in a\.yaml/);
  });
});

describe('operations (AC 2)', () => {
  it('sets a field and keeps provenance', () => {
    const { tables, applied } = applyOverrides(rows(), load(entry()));
    expect(tables.kanji![0]).toMatchObject({ strokes: 9, ...P });
    expect(applied).toEqual([
      { id: 'o1', file: 'f.yaml', author: 'a', table: 'kanji', changed: true },
    ]);
  });
  it('adds a row, and is a no-op when it already exists', () => {
    const o = load(
      entry({
        op: 'add',
        target: { table: 'kanji', key: { literal: '木' } },
        row: {
          literal: '木',
          codepoint: 0x6728,
          strokes: 4,
          radicalNumber: 75,
          isJoyo: true,
          meanings: [],
          ...P,
        },
        field: undefined,
        value: undefined,
      }),
    );
    const once = applyOverrides(rows(), o).tables;
    expect(once.kanji).toHaveLength(2);
    expect(applyOverrides(once, o).applied[0]!.changed).toBe(false);
  });
  it('removes a row; removing a missing row is stale', () => {
    const o = load(entry({ op: 'remove', field: undefined, value: undefined }));
    const once = applyOverrides(rows(), o);
    expect(once.tables.kanji).toEqual([]);
    expect(() => applyOverrides(once.tables, o)).toThrow(StaleOverrideError);
  });
  it('fails an add onto an existing row with different content', () => {
    const o = load(
      entry({
        op: 'add',
        target: { table: 'kanji', key: { literal: '持' } },
        row: {
          literal: '持',
          codepoint: 1,
          strokes: 1,
          radicalNumber: 1,
          isJoyo: true,
          meanings: [],
          ...P,
        },
        field: undefined,
        value: undefined,
      }),
    );
    expect(() => applyOverrides(rows(), o)).toThrow(OverrideConflictError);
  });
  it('fails a set after a remove of the same row (stale)', () => {
    const o = load(
      entry({ op: 'remove', field: undefined, value: undefined }),
      entry({ id: 'o2' }),
    );
    expect(() => applyOverrides(rows(), o)).toThrow(/entry o2/);
  });
  it('rejects an add row without a required field', () => {
    expect(() =>
      load(
        entry({
          op: 'add',
          target: { table: 'kanji', key: { literal: '木' } },
          row: { literal: '木' },
          field: undefined,
          value: undefined,
        }),
      ),
    ).toThrow(/without the required field "codepoint"/);
  });
  it('fails the provenance check for an added row with empty provenance', () => {
    const o = load(
      entry({
        op: 'add',
        target: { table: 'kradfile', key: { literal: '木' } },
        row: {
          literal: '木',
          codepoint: 1,
          components: [],
          source: '',
          sourceVersion: 'v',
          license: 'l',
        },
        field: undefined,
        value: undefined,
      }),
    );
    expect(() => assertProvenance(applyOverrides(rows(), o).tables)).toThrow('source');
  });
  it('adds and removes list elements', () => {
    const target = { table: 'kradfile', key: { literal: '井' } };
    const add = load(
      entry({
        target,
        field: 'components',
        value: undefined,
        add: { component: '十', radical: null },
      }),
    );
    const rem = load(
      entry({
        id: 'o2',
        target,
        field: 'components',
        value: undefined,
        remove: { component: '一' },
      }),
    );
    const out = applyOverrides(applyOverrides(rows(), add).tables, rem).tables;
    expect(out.kradfile![0]!.components).toEqual([
      { component: '田', radical: null },
      { component: '十', radical: null },
    ]);
  });
});

describe('stale overrides (AC 2)', () => {
  it('fails the build, naming file, entry and target, and lists them all', () => {
    const o = load(
      entry({ target: { table: 'kanji', key: { literal: '無' } } }),
      entry({ id: 'o2', target: { table: 'kanji', key: { literal: '有' } } }),
    );
    expect(() => applyOverrides(rows(), o)).toThrow(StaleOverrideError);
    expect(() => applyOverrides(rows(), o)).toThrow(/f\.yaml: entry o1[\s\S]*f\.yaml: entry o2/);
  });
  it('treats a missing table as stale', () => {
    expect(() => applyOverrides({}, load(entry()))).toThrow(StaleOverrideError);
  });
});

describe('provenance (AC 4)', () => {
  it('passes complete rows and names empty fields', () => {
    expect(() => assertProvenance(rows())).not.toThrow();
    const bad: Tables = { kanji: [{ literal: 'x', source: 'a', sourceVersion: '', license: 'l' }] };
    expect(() => assertProvenance(bad)).toThrow(ProvenanceError);
    expect(() => assertProvenance(bad)).toThrow('kanji[0].sourceVersion');
  });
  it('lists applied overrides in the summary', () => {
    const { applied } = applyOverrides(rows(), load(entry()));
    expect(overrideSummaryLines(applied)).toEqual([
      'overrides applied: 1 (1 changed rows)',
      '  o1 (f.yaml, a)',
    ]);
  });
});

describe('overridesFromDecisions (AC 3)', () => {
  const item = (id: string, suggested: Record<string, unknown> | null) => ({
    id,
    check: 'strokes' as const,
    kanji: '持',
    freqRank: null,
    evidence: {},
    suggested,
  });
  const dec = (id: string, decision: 'accept' | 'flag') => ({
    id,
    decision,
    reason: 'why',
    author: 'owner',
    evidence: { k: 1 },
  });
  it('keeps reason, author and evidence; ignores flags; reports what it skips', () => {
    const out = overridesFromDecisions(
      [dec('s', 'accept'), dec('f', 'flag'), dec('gone', 'accept'), dec('n', 'accept')],
      [
        item('s', { field: 'strokes', value: 9 }),
        item('f', { field: 'strokes', value: 1 }),
        item('n', null),
      ],
    );
    expect(out.overrides).toEqual([
      {
        id: 's',
        op: 'set',
        field: 'strokes',
        reason: 'why',
        author: 'owner',
        evidence: { k: 1 },
        target: { table: 'kanji', key: { literal: '持' } },
        value: 9,
      },
    ]);
    expect(out.skipped).toHaveLength(2);
    // The generated entry passes validation.
    expect(validateOverrideDocument({ overrides: out.overrides }, 'review.yaml')).toHaveLength(1);
  });
});
