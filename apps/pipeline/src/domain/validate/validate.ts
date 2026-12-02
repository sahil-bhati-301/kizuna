/**
 * Release validation (W03-4 AC 1, 2, 3, 5; pipeline.md §3.3 "Validation rules, enforced in CI";
 * content.md §3.1, §7.5). Pure: tables in, report out; every list is sorted, so the report does
 * not depend on row order.
 */
import { compareCodePoints } from '../enrich/index.ts';
import { DIFF_TABLES, compareKeys, rowKey } from '../diff/index.ts';
import type { Row } from '../diff/index.ts';

export type { Row };
export type Tables = Readonly<Record<string, readonly Row[]>>;

export const KANJI_RULES = ['keyword', 'core-reading', 'decomposition', 'stroke-svg'] as const;
export type KanjiRule = (typeof KANJI_RULES)[number];
export type RuleCounts = Record<KanjiRule, number>;

/** A row removed by the build's `dropDangling` (Q7), keyed as `rowKey`. */
export interface DroppedRow {
  readonly table: string;
  readonly key: string;
}

export interface ValidateInput {
  readonly tables: Tables;
  /** Kanji with a stroke SVG in the KanjiVG bundle. */
  readonly strokeSvgs: ReadonlySet<string>;
  readonly dropped?: readonly DroppedRow[];
  /**
   * Q10, Q11: kanji that KanjiVG gives sub-elements, from the KanjiVG import (passed by the
   * build). Default: kanji with kanji_component rows in the release or dropped by the build.
   */
  readonly kanjivgDecomposed?: ReadonlySet<string>;
}

export interface KanjiFailure {
  kanji: string;
  rules: KanjiRule[];
}
export interface DanglingRef {
  table: string;
  key: string;
  field: string;
  missing: string;
}
export interface CurriculumWordFailure {
  entSeq: number;
  headword: string;
  /** Positions with no reading and no jukujikun/ateji tag. */
  positions: number[];
}
export interface MissingAlignedWord {
  kanji: string;
  readingId: string;
}

export interface ValidationReport {
  /** Teachable (Jōyō) kanji checked. */
  teachable: number;
  /** Q10: teachable kanji passing decomposition as atomic (stroke SVG, no KanjiVG sub-elements). */
  atomic: number;
  kanjiFailures: KanjiFailure[];
  ruleCounts: RuleCounts;
  /** Keyword status of the teachable kanji that have one (Q1 b). */
  keywords: { reviewed: number; draft: number; placeholder: number };
  dangling: DanglingRef[];
  curriculumWords: CurriculumWordFailure[];
  missingAlignedWord: MissingAlignedWord[];
  dropped: DroppedRow[];
}

const KEYWORD_SOURCE = 'kizuna-keywords';
export const ALIGNED_WITHOUT_READING = new Set(['jukujikun', 'ateji']);
const KIND_ORDER: Readonly<Record<string, number>> = { on: 0, kun: 1, nanori: 2 };

const cp = (s: string): number => s.codePointAt(0) ?? 0;
const rows = (t: Tables, name: string): readonly Row[] => t[name] ?? [];
const nonEmpty = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';

function keywordStatus(row: Row): 'reviewed' | 'draft' | 'placeholder' {
  if (row.source !== KEYWORD_SOURCE) return 'placeholder';
  return row.sourceVersion === 'keywords-reviewed' ? 'reviewed' : 'draft';
}

/** The ID sets that references resolve against, by item type. */
function itemIds(t: Tables): Map<string, Set<string>> {
  const ids = (name: string, field: string) => new Set(rows(t, name).map((r) => String(r[field])));
  return new Map([
    ['radical', ids('radical', 'number')],
    ['kanji', ids('kanji', 'literal')],
    ['component', ids('component', 'slug')],
    ['reading', ids('reading', 'id')],
    ['word', ids('word', 'entSeq')],
    ['sentence', ids('sentence', 'id')],
  ]);
}

const TABLE_RANK = new Map<string, number>(DIFF_TABLES.map((t, i) => [t, i]));
const tableRank = (t: string): number => TABLE_RANK.get(t) ?? DIFF_TABLES.length;

function findDangling(t: Tables): DanglingRef[] {
  const ids = itemIds(t);
  const out: DanglingRef[] = [];
  const has = (type: string, id: unknown) => ids.get(type)?.has(String(id)) === true;
  const check = (table: string, row: Row, field: string, type: string) => {
    if (!has(type, row[field]))
      out.push({ table, key: rowKey(table, row), field, missing: String(row[field]) });
  };
  for (const r of rows(t, 'kanji_component')) {
    check('kanji_component', r, 'kanjiLiteral', 'kanji');
    check('kanji_component', r, 'componentSlug', 'component');
  }
  for (const r of rows(t, 'reading')) check('reading', r, 'kanjiLiteral', 'kanji');
  for (const r of rows(t, 'word_kanji')) {
    check('word_kanji', r, 'wordEntSeq', 'word');
    check('word_kanji', r, 'kanjiLiteral', 'kanji');
    if (r.readingId !== null && r.readingId !== undefined)
      check('word_kanji', r, 'readingId', 'reading');
  }
  for (const r of rows(t, 'sentence')) {
    const missing = new Set<string>();
    for (const w of (r.wordIds as readonly unknown[] | null) ?? [])
      if (!has('word', w)) missing.add(String(w));
    for (const m of missing)
      out.push({ table: 'sentence', key: rowKey('sentence', r), field: 'wordIds', missing: m });
  }
  for (const r of rows(t, 'relation')) {
    check('relation', r, 'fromId', String(r.fromType));
    check('relation', r, 'toId', String(r.toType));
  }
  for (const r of rows(t, 'feature_tag')) check('feature_tag', r, 'itemId', String(r.itemType));
  for (const r of rows(t, 'item_keyword')) check('item_keyword', r, 'itemId', String(r.itemType));
  return out.sort(
    (a, b) =>
      tableRank(a.table) - tableRank(b.table) ||
      compareKeys(a.key, b.key) ||
      compareCodePoints(a.field, b.field) ||
      compareKeys(a.missing, b.missing),
  );
}

export function validateRelease(input: ValidateInput): ValidationReport {
  const t = input.tables;
  const teachable = rows(t, 'kanji')
    .filter((k) => k.isJoyo === true)
    .map((k) => String(k.literal))
    .sort((a, b) => cp(a) - cp(b));
  const joyo = new Set(teachable);

  // Per-kanji rules (AC 1).
  const keywordOf = new Map<string, Row>();
  for (const k of rows(t, 'item_keyword'))
    if (k.itemType === 'kanji' && nonEmpty(k.keyword)) keywordOf.set(String(k.itemId), k);
  const withCore = new Set(
    rows(t, 'reading')
      .filter((r) => r.isCore === true)
      .map((r) => String(r.kanjiLiteral)),
  );
  const decomposed = new Set(rows(t, 'kanji_component').map((r) => String(r.kanjiLiteral)));
  // Q11: a kanji whose kanji_component rows the build dropped (Q7) is not atomic.
  const lostRows = new Set(
    (input.dropped ?? [])
      .filter((d) => d.table === 'kanji_component')
      .map((d) => d.key.split('|')[0]!),
  );
  // Q10: atomic = a stroke SVG and no sub-elements in KanjiVG (W03-1 Q5).
  const hasSubElements = (k: string) =>
    input.kanjivgDecomposed?.has(k) ?? (decomposed.has(k) || lostRows.has(k));
  const isAtomic = (k: string) =>
    !decomposed.has(k) && !hasSubElements(k) && !lostRows.has(k) && input.strokeSvgs.has(k);
  const passes: Record<KanjiRule, (k: string) => boolean> = {
    keyword: (k) => keywordOf.has(k),
    'core-reading': (k) => withCore.has(k),
    decomposition: (k) => decomposed.has(k) || isAtomic(k),
    'stroke-svg': (k) => input.strokeSvgs.has(k),
  };
  const ruleCounts: RuleCounts = {
    keyword: 0,
    'core-reading': 0,
    decomposition: 0,
    'stroke-svg': 0,
  };
  const keywords = { reviewed: 0, draft: 0, placeholder: 0 };
  const kanjiFailures: KanjiFailure[] = [];
  let atomic = 0;
  for (const k of teachable) {
    if (isAtomic(k)) atomic += 1;
    const kw = keywordOf.get(k);
    if (kw) keywords[keywordStatus(kw)] += 1;
    const failed = KANJI_RULES.filter((rule) => !passes[rule](k));
    for (const rule of failed) ruleCounts[rule] += 1;
    if (failed.length > 0) kanjiFailures.push({ kanji: k, rules: failed });
  }

  // Curriculum words (Q2 a): is_common words with at least one Jōyō kanji.
  const words = new Map(rows(t, 'word').map((w) => [Number(w.entSeq), w]));
  const wkByWord = new Map<number, Row[]>();
  for (const r of rows(t, 'word_kanji')) {
    const e = Number(r.wordEntSeq);
    const list = wkByWord.get(e);
    if (list) list.push(r);
    else wkByWord.set(e, [r]);
  }
  const curriculumWords: CurriculumWordFailure[] = [];
  const passing = new Set<number>();
  for (const [entSeq, wk] of wkByWord) {
    const w = words.get(entSeq);
    if (w?.isCommon !== true || !wk.some((r) => joyo.has(String(r.kanjiLiteral)))) continue;
    const positions = wk
      .filter(
        (r) =>
          (r.readingId === null || r.readingId === undefined) &&
          !ALIGNED_WITHOUT_READING.has(String(r.phenomenon)),
      )
      .map((r) => Number(r.position))
      .sort((a, b) => a - b);
    if (positions.length === 0) passing.add(entSeq);
    else curriculumWords.push({ entSeq, headword: String(w.headword), positions });
  }
  curriculumWords.sort((a, b) => a.entSeq - b.entSeq);

  // Core primary reading has an aligned curriculum word (AC 3, Q8): listed, never failed.
  const aligned = new Set<string>();
  for (const [entSeq, wk] of wkByWord)
    if (passing.has(entSeq))
      for (const r of wk)
        if (r.readingId !== null && r.readingId !== undefined) aligned.add(String(r.readingId));
  const missingAlignedWord = rows(t, 'reading')
    .filter(
      (r) =>
        r.isCore === true &&
        r.isPrimaryOfKind === true &&
        joyo.has(String(r.kanjiLiteral)) &&
        !aligned.has(String(r.id)),
    )
    .map((r) => ({ kanji: String(r.kanjiLiteral), readingId: String(r.id), kind: String(r.kind) }))
    .sort(
      (a, b) =>
        cp(a.kanji) - cp(b.kanji) ||
        (KIND_ORDER[a.kind] ?? 3) - (KIND_ORDER[b.kind] ?? 3) ||
        compareCodePoints(a.readingId, b.readingId),
    )
    .map(({ kanji, readingId }) => ({ kanji, readingId }));

  const dropped = (input.dropped ?? [])
    .map((d) => ({ table: d.table, key: d.key }))
    .sort((a, b) => compareCodePoints(a.table, b.table) || compareKeys(a.key, b.key));

  return {
    teachable: teachable.length,
    atomic,
    kanjiFailures,
    ruleCounts,
    keywords,
    dangling: findDangling(t),
    curriculumWords,
    missingAlignedWord,
    dropped,
  };
}

const MAX_SUMMARY_LINES = 40;
const TOP_FAILING = 20;
const DANGLING_EXAMPLES = 3;

const perTable = (items: readonly { table: string }[]): string => {
  const counts = new Map<string, number>();
  for (const i of items) counts.set(i.table, (counts.get(i.table) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => tableRank(a[0]) - tableRank(b[0]) || compareCodePoints(a[0], b[0]))
    .map(([t, n]) => `${t} ${n}`)
    .join(', ');
};

/** The human summary (AC 5): at most 40 lines, counts per rule and the top 20 failing kanji. */
export function summaryLines(report: ValidationReport): string[] {
  const r = report;
  const lines = [
    `validation: ${r.teachable} teachable kanji, ${r.kanjiFailures.length} failing at least one rule`,
    'per-kanji rule failures:',
    ...KANJI_RULES.map((rule) => `  ${rule}: ${r.ruleCounts[rule]}`),
    `atomic kanji (decomposition passed with a stroke SVG and no sub-elements): ${r.atomic}`,
    `keywords: reviewed ${r.keywords.reviewed}, draft ${r.keywords.draft}, placeholder ${r.keywords.placeholder}`,
    `dangling references: ${r.dangling.length}${r.dangling.length > 0 ? ` (${perTable(r.dangling)})` : ''}`,
    ...r.dangling
      .slice(0, DANGLING_EXAMPLES)
      .map((d) => `  ${d.table} ${d.key}: ${d.field} ${d.missing} is missing`),
    `curriculum words failing the aligned-reading rule (report only): ${r.curriculumWords.length}`,
    `core primary readings with no aligned curriculum word (report only): ${r.missingAlignedWord.length}, on ${new Set(r.missingAlignedWord.map((m) => m.kanji)).size} kanji`,
    `rows dropped by the build (report only): ${r.dropped.length}${r.dropped.length > 0 ? ` (${perTable(r.dropped)})` : ''}`,
  ];
  const top = [...r.kanjiFailures]
    .sort((a, b) => b.rules.length - a.rules.length || cp(a.kanji) - cp(b.kanji))
    .slice(0, TOP_FAILING);
  if (top.length > 0) {
    lines.push(`top ${top.length} failing kanji (most rules first):`);
    for (const f of top) lines.push(`  ${f.kanji} ${f.rules.join(', ')}`);
  }
  return lines.slice(0, MAX_SUMMARY_LINES);
}

export interface CiVerdict {
  ok: boolean;
  reasons: string[];
}

/**
 * CI gate (Q4 a, Q5, Q6, Q7). Dangling references always fail. Against a previous release's
 * per-rule counts, any rule count that rises fails; `previous` null is the empty baseline (0.1.0),
 * where per-kanji failures do not fail. `strict` fails on any per-kanji failure. Curriculum words,
 * missing aligned words and dropped rows never fail.
 */
export function ciVerdict(
  report: ValidationReport,
  opts: { previous: Readonly<Record<string, number>> | null; strict: boolean },
): CiVerdict {
  const reasons: string[] = [];
  if (report.dangling.length > 0)
    reasons.push(`${report.dangling.length} dangling references (${perTable(report.dangling)})`);
  for (const rule of KANJI_RULES) {
    const now = report.ruleCounts[rule];
    const before = opts.previous?.[rule] ?? 0;
    if (opts.previous !== null && now > before)
      reasons.push(`rule ${rule}: ${now} failing kanji, up from ${before} (regression)`);
    else if (opts.strict && now > 0) reasons.push(`rule ${rule}: ${now} failing kanji (--strict)`);
  }
  return { ok: reasons.length === 0, reasons };
}
