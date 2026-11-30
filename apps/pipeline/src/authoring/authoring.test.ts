/**
 * W03-6 tests: packet builder, each machine check, sheet writer, reviewed-safe merge, and the
 * golden (five-kanji fixture → packet YAML and review CSV, byte-compared).
 * Regenerate the goldens with UPDATE_GOLDEN=1.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkDrafts } from './check.ts';
import type { KanjiContext } from './check.ts';
import { mergeDrafts, parseDrafts, serialiseDrafts } from './drafts.ts';
import type { DraftEntry } from './drafts.ts';
import { DRAFTS, INPUTS, prov } from './fixture.ts';
import { buildPackets, parsePacket, renderPacket } from './packets.ts';
import { renderSheet, unreviewedBatch } from './sheet.ts';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const flags = (entries: DraftEntry[], ctx: Map<string, KanjiContext> = new Map()) =>
  Object.fromEntries(checkDrafts(entries, ctx).map((r) => [r.kanji, r.flags]));
const d = (kanji: string, keyword: string, extra: Partial<DraftEntry> = {}): DraftEntry => ({
  kanji,
  keyword,
  ...prov,
  ...extra,
});

describe('buildPackets (AC 1)', () => {
  const [packet] = buildPackets(INPUTS);
  it('keeps Jōyō kanji only, in frequency order, null ranks last', () => {
    expect(packet?.kanji.map((k) => k.literal)).toEqual(['日', '本', '木', '林', '森']);
  });
  it('splits into packets of the given size, numbered from 001', () => {
    const packets = buildPackets(INPUTS, 2);
    expect(packets.map((p) => [p.id, p.kanji.length])).toEqual([
      ['001', 2],
      ['002', 2],
      ['003', 1],
    ]);
  });
  it('lists at most three common words, best rank first, without duplicates', () => {
    const words = packet?.kanji[0]?.words.map((w) => w.word);
    expect(words).toEqual(['日本', '日本語', '日曜日']);
  });
  it('drops self-components and adds keywords only where known', () => {
    const k = Object.fromEntries((packet?.kanji ?? []).map((x) => [x.literal, x.components]));
    expect(k['日']).toEqual([]);
    expect(k['本']).toEqual([{ char: '木', keyword: 'tree' }, { char: '一' }]);
  });
  it('gives byte-identical output for the same inputs', () => {
    expect(renderPacket(buildPackets(INPUTS)[0]!)).toBe(renderPacket(buildPackets(INPUTS)[0]!));
  });
});

describe('checkDrafts (AC 3)', () => {
  it('accepts one to three English words', () => {
    expect(flags([d('a', 'sun'), d('b', 'deep forest'), d('c', 'well-known thing')])).toEqual({
      a: [],
      b: [],
      c: [],
    });
  });
  it('flags empty, four-word and non-English keywords as W_WORDS', () => {
    const f = flags([d('a', ''), d('b', 'one two three four'), d('c', '日本')]);
    expect(f['a']).toContain('W_WORDS');
    expect(f['b']).toContain('W_WORDS');
    expect(f['c']).toContain('W_WORDS');
  });
  it('flags every kanji sharing a keyword, ignoring case', () => {
    const f = flags([d('a', 'Tree'), d('b', 'tree'), d('c', 'sun')]);
    expect(f['a']).toEqual(['W_DUPLICATE']);
    expect(f['b']).toEqual(['W_DUPLICATE']);
    expect(f['c']).toEqual([]);
  });
  it('flags a keyword equal to a component keyword as M_COMPONENT_LEAK', () => {
    const ctx = new Map([['林', { meanings: [], components: ['木'] }]]);
    const f = flags([d('木', 'tree'), d('林', 'Tree grove')], ctx);
    expect(f['林']).toEqual([]);
    const g = flags([d('木', 'tree'), d('林', 'TREE')], ctx);
    expect(g['林']).toContain('M_COMPONENT_LEAK');
  });
  it('flags missing or partial provenance as W_PROVENANCE', () => {
    const bare: DraftEntry = { kanji: 'a', keyword: 'sun' };
    expect(flags([bare])['a']).toEqual(['W_PROVENANCE']);
    expect(flags([d('a', 'sun', { model: '' })])['a']).toEqual(['W_PROVENANCE']);
    expect(flags([d('a', 'sun', { date: '30/11/2026' })])['a']).toEqual(['W_PROVENANCE']);
    expect(flags([d('a', 'sun', { status: 'done' })])['a']).toEqual(['W_PROVENANCE']);
    expect(flags([d('a', 'sun', { drafted_by: 'human' })])['a']).toEqual(['W_PROVENANCE']);
  });
  it('flags an unchanged KANJIDIC2 meaning unless a reason is given', () => {
    const ctx = new Map([['日', { meanings: ['day', 'sun'], components: [] }]]);
    expect(flags([d('日', 'Sun')], ctx)['日']).toEqual(['W_COPIED_MEANING']);
    expect(flags([d('日', 'sun', { reason: 'best fit' })], ctx)['日']).toEqual([]);
  });
  it('flags, never drops: one result per entry', () => {
    expect(checkDrafts([d('a', ''), d('b', 'x')], new Map())).toHaveLength(2);
  });
});

describe('mergeDrafts (AC 2)', () => {
  it('replaces drafts, adds new entries, and never overwrites a reviewed entry', () => {
    const existing = [d('a', 'old'), d('b', 'kept', { status: 'reviewed' })];
    const { entries, skippedReviewed } = mergeDrafts(existing, [
      d('a', 'new'),
      d('b', 'clobber'),
      d('c', 'fresh'),
    ]);
    const m = Object.fromEntries(entries.map((e) => [e.kanji, e.keyword]));
    expect(m).toEqual({ a: 'new', b: 'kept', c: 'fresh' });
    expect(skippedReviewed).toEqual(['b']);
  });
  it('round-trips through YAML', () => {
    expect(parseDrafts(serialiseDrafts(DRAFTS))).toEqual(
      [...DRAFTS].sort((a, b) => a.kanji.codePointAt(0)! - b.kanji.codePointAt(0)!),
    );
  });
});

describe('review sheet (AC 4)', () => {
  const kanji = new Map(buildPackets(INPUTS)[0]!.kanji.map((k) => [k.literal, k]));
  it('lists only unreviewed drafts, in batches', () => {
    const entries = [d('a', 'x'), d('b', 'y', { status: 'reviewed' }), d('c', 'z')];
    expect(unreviewedBatch(entries, 1).map((e) => e.kanji)).toEqual(['a', 'c']);
    expect(unreviewedBatch(entries, 1, 1).map((e) => e.kanji)).toEqual(['a']);
    expect(unreviewedBatch(entries, 2, 1).map((e) => e.kanji)).toEqual(['c']);
  });
  it('quotes commas and quotes, and leaves the decision column empty', () => {
    const csv = renderSheet([d('日', 'say "hi", ok')], kanji);
    const row = csv.split('\n')[1]!;
    expect(row).toContain('"say ""hi"", ok"');
    expect(row.endsWith(',')).toBe(true);
  });
});

describe('golden: five-kanji fixture', () => {
  const check = (file: string, out: string) => {
    if (process.env.UPDATE_GOLDEN) writeFileSync(at(file), out);
    expect(out).toBe(readFileSync(at(file), 'utf8'));
  };
  const [packet] = buildPackets(INPUTS);
  it('packet YAML matches byte for byte', () => {
    check('./__golden__/packet-001.golden', renderPacket(packet!));
  });
  it('review CSV matches byte for byte', () => {
    const kanji = new Map(parsePacket(renderPacket(packet!)).kanji.map((k) => [k.literal, k]));
    check('./__golden__/keyword-review.golden', renderSheet(DRAFTS, kanji));
  });
});
