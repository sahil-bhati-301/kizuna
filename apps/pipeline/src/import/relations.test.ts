/**
 * W03-1 import: golden (持 待 特 寺 青 清 晴 精 請 静 未 末 土 士 己 → relation rows, byte-compared),
 * determinism (AC 5), run summary (AC 5), curated seed list (AC 2) and the full-Jōyō time budget.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { RelationInput, RelKanjiComponent } from '../domain/relations/index.ts';
import {
  importRelations,
  parseVisualCurated,
  relationSummaryLines,
  serialiseRelations,
} from './relations.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(HERE, '__golden__/relations-import.json');
const FIXTURE = join(HERE, '__golden__/relations-fixture.json');
const CURATED = join(HERE, '../../../../content/relations/visual-curated.yaml');
const input = JSON.parse(readFileSync(FIXTURE, 'utf8')) as RelationInput;

const run = (i: RelationInput = input) => serialiseRelations(importRelations(i));

/** Compare by code point, not UTF-16 unit. */
const cmp = (a: string, b: string): number => {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
};

describe('relations import (W03-1 AC 5)', () => {
  it('matches the reviewed golden file byte for byte', () => {
    if (!existsSync(GOLDEN) && process.env['UPDATE_GOLDEN']) writeFileSync(GOLDEN, run());
    expect(readFileSync(GOLDEN, 'utf8')).toBe(run());
  });

  it('gives byte-identical output for the same and for shuffled inputs', () => {
    const rev = <T>(a: readonly T[]) => [...a].reverse();
    expect(run()).toBe(run());
    expect(
      run({
        ...input,
        kanji: rev(input.kanji),
        teachSet: rev(input.teachSet),
        components: rev(input.components),
        kanjiComponents: rev(input.kanjiComponents),
        readings: rev(input.readings),
        curatedVisual: rev(input.curatedVisual),
      }),
    ).toBe(run());
  });

  it('sorts rows by primary key (fromType, fromId, toType, toId, kind)', () => {
    const { rows } = importRelations(input);
    const key = (r: (typeof rows)[number]) => [r.fromType, r.fromId, r.toType, r.toId, r.kind];
    for (let i = 1; i < rows.length; i++) {
      const a = key(rows[i - 1]!);
      const b = key(rows[i]!);
      const d = a.map((v, j) => cmp(v, b[j]!)).find((v) => v !== 0) ?? 0;
      expect(d, `${a.join(' ')} before ${b.join(' ')}`).toBeLessThan(0);
    }
  });

  it('summarises edge counts per kind, total, weight distribution and phonetic exceptions', () => {
    const result = importRelations(input);
    const lines = relationSummaryLines(result);
    const text = lines.join('\n');
    for (const kind of ['shares_component', 'visual_similar', 'phonetic_series']) {
      const n = result.rows.filter((r) => r.kind === kind).length;
      expect(lines.some((l) => l.includes(kind) && l.includes(String(n)))).toBe(true);
    }
    expect(lines.some((l) => /total/i.test(l) && l.includes(String(result.rows.length)))).toBe(
      true,
    );
    expect(text).toMatch(/weight/i);
    // 寺 → 待 and 寺 → 特 are the fixture's two exceptions.
    expect(lines.some((l) => /exception/i.test(l) && /\b2\b/.test(l))).toBe(true);
  });

  it('skips curated pairs outside the teach set and counts them in the summary (Q7)', () => {
    // Fixture lists 己–已, 已–巳, 己–巳: 已 and 巳 are not in the teach set.
    const result = importRelations(input);
    const outside = new Set(['已', '巳']);
    expect(result.rows.some((r) => outside.has(r.fromId) || outside.has(r.toId))).toBe(false);
    const lines = relationSummaryLines(result);
    expect(lines.some((l) => /curated/i.test(l) && /skip/i.test(l) && /\b3\b/.test(l))).toBe(true);
    // With 已 and 巳 in the teach set none are skipped.
    const wider = importRelations({
      ...input,
      kanji: [
        ...input.kanji,
        { literal: '已', strokes: 3, isJoyo: false },
        { literal: '巳', strokes: 3, isJoyo: false },
      ],
      teachSet: [...input.teachSet, '已', '巳'],
    });
    expect(
      relationSummaryLines(wider).some(
        (l) => /curated/i.test(l) && /skip/i.test(l) && /\b[1-9]\d*\b/.test(l),
      ),
    ).toBe(false);
  });
});

describe('curated seed list (content/relations/visual-curated.yaml, AC 2)', () => {
  it('lists 未 ↔ 末, 土 ↔ 士 and links 己 已 巳, each pair with a reason and an author', () => {
    const pairs = parseVisualCurated(readFileSync(CURATED, 'utf8'));
    const has = (a: string, b: string) =>
      pairs.some((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a));
    expect(has('未', '末')).toBe(true);
    expect(has('土', '士')).toBe(true);
    const trio = pairs.filter(
      (p) => ['己', '已', '巳'].includes(p.a) && ['己', '已', '巳'].includes(p.b),
    );
    expect(new Set(trio.flatMap((p) => [p.a, p.b]))).toEqual(new Set(['己', '已', '巳']));
    for (const p of pairs) {
      expect(p.reason.trim()).not.toBe('');
      expect(p.author.trim()).not.toBe('');
    }
  });
});

describe('full Jōyō scale (AC 5)', () => {
  it('computes 2,136 kanji in under 30 s', () => {
    // Deterministic synthetic teach set: LCG-chosen components, a few very common (口-like).
    let seed = 42;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const POS = ['hen', 'tsukuri', 'kanmuri', 'ashi', 'none'];
    const N = 2136;
    const kanji = Array.from({ length: N }, (_, i) => ({
      literal: String.fromCodePoint(0x4e00 + i),
      strokes: 1 + Math.floor(next() * 23),
      isJoyo: true,
    }));
    const kc: RelKanjiComponent[] = [];
    for (const { literal } of kanji) {
      const n = 2 + Math.floor(next() * 4);
      for (let j = 0; j < n; j++) {
        const r = next();
        const slug = r < 0.3 ? `c${Math.floor(r * 20)}` : `c${Math.floor(next() * 400)}`;
        kc.push({
          kanjiLiteral: literal,
          componentSlug: slug,
          position: POS[Math.floor(next() * POS.length)]!,
          role: next() < 0.2 ? 'phonetic' : 'unknown',
          depth: 1 + Math.floor(next() * 3),
          ord: j + 1,
        });
      }
    }
    const synthetic: RelationInput = {
      kanji,
      teachSet: kanji.map((k) => k.literal),
      components: Array.from({ length: 400 }, (_, i) => ({
        slug: `c${i}`,
        kanjiLiteral: kanji[i * 5]!.literal,
      })),
      kanjiComponents: kc,
      readings: kanji.map(({ literal }) => ({
        kanjiLiteral: literal,
        kind: 'on',
        kana: ['せい', 'じ', 'こう', 'し'][Math.floor(next() * 4)]!,
        isJoyo: true,
      })),
      curatedVisual: [],
    };
    const t0 = performance.now();
    const result = importRelations(synthetic);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(30_000);
    expect(relationSummaryLines(result).some((l) => l.includes(String(result.rows.length)))).toBe(
      true,
    );
  }, 60_000);
});
