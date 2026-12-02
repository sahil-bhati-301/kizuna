/**
 * Overrides (W03-3): validation of parsed override documents and their application to in-memory
 * rows. Pure: file reading and YAML parsing live in review/.
 */
import { PROVENANCE_FIELDS, TABLES } from './tables.ts';
import type { FieldSpec } from './tables.ts';

export type Row = Readonly<Record<string, unknown>>;
export type Tables = Readonly<Record<string, readonly Row[]>>;

/** How a `set` changes its field: replace the value, or add or remove one element of a list field. */
export type SetMode = 'value' | 'add' | 'remove';

export type Change =
  | { readonly op: 'set'; readonly field: string; readonly mode: SetMode; readonly value: unknown }
  | { readonly op: 'add'; readonly row: Row }
  | { readonly op: 'remove' };

export interface Override {
  readonly id: string;
  readonly file: string;
  readonly table: string;
  readonly key: Row;
  readonly change: Change;
  readonly reason: string;
  readonly author: string;
  readonly evidence?: Row;
}

export class OverrideError extends Error {}
/** An override whose target is missing after a re-import (AC 2): fails the build. */
export class StaleOverrideError extends OverrideError {}
/** An `add` onto a row that exists with different content. */
export class OverrideConflictError extends OverrideError {}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON with sorted keys, for equality. */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (isRecord(v))
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)
      .join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

function typeOk(spec: FieldSpec, v: unknown): boolean {
  if (v === null) return spec.nullable === true;
  switch (spec.type) {
    case 'string':
      return typeof v === 'string';
    case 'integer':
      return Number.isInteger(v);
    case 'boolean':
      return typeof v === 'boolean';
    case 'list':
      return Array.isArray(v);
  }
}

const OPS = ['set', 'add', 'remove'] as const;

/** Validates one parsed override file; `doc` is the YAML document. Errors name the file and entry. */
export function validateOverrideDocument(doc: unknown, file: string): Override[] {
  if (doc === null || doc === undefined) return [];
  const list = isRecord(doc) ? doc.overrides : undefined;
  if (list === null) return [];
  if (!Array.isArray(list)) throw new OverrideError(`${file}: "overrides" must be a list`);
  return list.map((raw, i) => {
    const e = isRecord(raw) ? raw : {};
    const label = `${file}: entry ${typeof e.id === 'string' && e.id ? e.id : `#${i + 1}`}`;
    const fail = (msg: string): never => {
      throw new OverrideError(`${label} ${msg}`);
    };
    for (const f of ['id', 'reason', 'author'] as const)
      if (typeof e[f] !== 'string' || e[f].trim() === '') fail(`is missing "${f}"`);
    const target = e.target;
    if (!isRecord(target)) return fail('needs a "target" with "table" and "key"');
    const spec = typeof target.table === 'string' ? TABLES[target.table] : undefined;
    if (!spec) return fail(`has an unknown table "${String(target.table)}"`);
    const table = target.table as string;
    const key = target.key;
    if (!isRecord(key)) return fail(`target needs a "key" mapping with ${spec.key.join(', ')}`);
    for (const k of Object.keys(key))
      if (!spec.key.includes(k))
        fail(`has "${k}" in the key of ${table}; the key is ${spec.key.join(', ')}`);
    for (const k of spec.key) {
      const fs = spec.fields[k]!;
      if (!(k in key) || !typeOk(fs, key[k]))
        fail(`has a missing or invalid key field "${k}" for ${table}`);
    }
    if (!OPS.includes(e.op as (typeof OPS)[number]))
      fail(`has an unknown operation "${String(e.op)}" (set, add or remove)`);
    if (e.evidence !== undefined && !isRecord(e.evidence))
      fail('has an "evidence" that is not a mapping');
    const base = {
      id: e.id as string,
      file,
      table,
      key: key as Row,
      reason: e.reason as string,
      author: e.author as string,
      ...(e.evidence !== undefined ? { evidence: e.evidence as Row } : {}),
    };
    if (e.op === 'remove') return { ...base, change: { op: 'remove' } };
    if (e.op === 'add') {
      const row = e.row;
      if (!isRecord(row)) return fail('needs a "row" mapping');
      for (const [f, v] of Object.entries(row)) {
        const fs = spec.fields[f];
        if (!fs) fail(`has an unknown field "${f}" in its row for ${table}`);
        else if (!typeOk(fs, v)) fail(`has an invalid value for "${f}" in its row`);
      }
      for (const k of spec.key)
        if (canon(row[k]) !== canon(key[k]))
          fail(`has a row whose "${k}" differs from its target key`);
      for (const [f, fs] of Object.entries(spec.fields))
        if (!(f in row) && !fs.nullable && !fs.optional)
          fail(`has a row without the required field "${f}"`);
      return { ...base, change: { op: 'add', row } };
    }
    const field = e.field;
    const fs = typeof field === 'string' ? spec.fields[field] : undefined;
    if (!fs) return fail(`has an unknown field "${String(field)}" for ${table}`);
    if (
      spec.key.includes(field as string) ||
      (PROVENANCE_FIELDS as readonly string[]).includes(field as string)
    )
      return fail(`cannot set "${String(field)}": keys and provenance are not overridable`);
    const modes = (['value', 'add', 'remove'] as const).filter((m) => e[m] !== undefined);
    if (modes.length !== 1) return fail('needs exactly one of "value", "add" or "remove"');
    const mode = modes[0]!;
    if (mode === 'value') {
      if (!typeOk(fs, e.value)) return fail(`has an invalid value for "${String(field)}"`);
    } else if (fs.type !== 'list') {
      return fail(`uses "${mode}" on "${String(field)}", which is not a list`);
    }
    return { ...base, change: { op: 'set', field: field as string, mode, value: e[mode] } };
  });
}

/** Validates all files together: a duplicate ID across or within files fails. Order: by file name, then entry. */
export function validateOverrideFiles(
  files: readonly { readonly name: string; readonly doc: unknown }[],
): Override[] {
  const out: Override[] = [];
  const seen = new Map<string, string>();
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    for (const o of validateOverrideDocument(f.doc, f.name)) {
      const first = seen.get(o.id);
      if (first !== undefined)
        throw new OverrideError(`${f.name}: entry ${o.id} repeats an id already used in ${first}`);
      seen.set(o.id, f.name);
      out.push(o);
    }
  }
  return out;
}

export interface AppliedOverride {
  readonly id: string;
  readonly file: string;
  readonly author: string;
  readonly table: string;
  /** False when the rows already held the correction (an idempotent re-run). */
  readonly changed: boolean;
}

export interface ApplyResult {
  readonly tables: Tables;
  readonly applied: readonly AppliedOverride[];
}

const matchesKey = (row: Row, key: Row) =>
  Object.keys(key).every((k) => canon(row[k]) === canon(key[k]));
const describe = (o: Override) => `${o.file}: entry ${o.id} (${o.table} ${canon(o.key)})`;

/** Removes list elements equal to `value`, or, for mappings, matching every field `value` names. */
function removeElement(list: readonly unknown[], value: unknown): unknown[] {
  return list.filter((el) =>
    isRecord(value) && isRecord(el)
      ? !Object.entries(value).every(([k, v]) => canon(el[k]) === canon(v))
      : canon(el) !== canon(value),
  );
}

/**
 * Applies the overrides in order, last in the build (AC 2; owner: strict stale). A `set` or `remove`
 * whose row is missing is stale and fails (all are listed); an `add` onto an existing row fails
 * unless the row is byte-identical (then it is a no-op). The same upstream plus the same overrides
 * always gives the same rows. Provenance is never touched.
 */
export function applyOverrides(tables: Tables, overrides: readonly Override[]): ApplyResult {
  const state = new Map<string, Row[]>(Object.entries(tables).map(([t, rows]) => [t, [...rows]]));
  const applied: AppliedOverride[] = [];
  const stale: string[] = [];
  const conflicts: string[] = [];
  for (const o of overrides) {
    const rows = state.get(o.table) ?? [];
    state.set(o.table, rows);
    const at = rows.findIndex((r) => matchesKey(r, o.key));
    let changed = false;
    const c = o.change;
    if (c.op === 'add') {
      if (at < 0) {
        rows.push(c.row);
        changed = true;
      } else if (canon(rows[at]) !== canon(c.row)) {
        conflicts.push(describe(o));
        continue;
      }
    } else if (at < 0) {
      stale.push(describe(o));
      continue;
    } else if (c.op === 'remove') {
      rows.splice(at, 1);
      changed = true;
    } else {
      const row = rows[at]!;
      const current = row[c.field];
      let next: unknown = c.value;
      if (c.mode !== 'value') {
        const items = Array.isArray(current) ? current : [];
        next =
          c.mode === 'add'
            ? items.some((el) => canon(el) === canon(c.value))
              ? items
              : [...items, c.value]
            : removeElement(items, c.value);
      }
      if (canon(current) !== canon(next)) {
        rows[at] = { ...row, [c.field]: next };
        changed = true;
      }
    }
    applied.push({ id: o.id, file: o.file, author: o.author, table: o.table, changed });
  }
  if (conflicts.length > 0)
    throw new OverrideConflictError(
      `add onto an existing row with different content: ${conflicts.join('; ')}`,
    );
  if (stale.length > 0)
    throw new StaleOverrideError(
      `stale overrides, target missing after re-import: ${stale.join('; ')}`,
    );
  return { tables: Object.fromEntries(state), applied };
}

/** The count line of the build summary (W04-5): the same text `overrideSummaryLines` starts with. */
export function overrideCountLine(applied: readonly AppliedOverride[]): string {
  const changed = applied.filter((a) => a.changed).length;
  return `overrides applied: ${applied.length} (${changed} changed rows)`;
}

/** Build summary lines (Q1 a): every applied override by id, file and author. */
export function overrideSummaryLines(applied: readonly AppliedOverride[]): string[] {
  return [overrideCountLine(applied), ...applied.map((a) => `  ${a.id} (${a.file}, ${a.author})`)];
}

export interface ProvenanceGap {
  readonly table: string;
  readonly row: number;
  readonly field: string;
}

/** AC 4: every row of every table needs non-empty `source`, `sourceVersion` and `license`. */
export function findProvenanceGaps(tables: Tables): ProvenanceGap[] {
  const gaps: ProvenanceGap[] = [];
  for (const [table, rows] of Object.entries(tables))
    rows.forEach((row, i) => {
      for (const field of PROVENANCE_FIELDS) {
        const v = row[field];
        if (typeof v !== 'string' || v.trim() === '') gaps.push({ table, row: i, field });
      }
    });
  return gaps;
}

export class ProvenanceError extends Error {}

/** Throws, naming the first gaps, if any row lacks provenance. */
export function assertProvenance(tables: Tables): void {
  const gaps = findProvenanceGaps(tables);
  if (gaps.length === 0) return;
  const shown = gaps.slice(0, 5).map((g) => `${g.table}[${g.row}].${g.field}`);
  throw new ProvenanceError(
    `${gaps.length} empty provenance field(s): ${shown.join(', ')}${gaps.length > 5 ? ', ...' : ''}`,
  );
}
