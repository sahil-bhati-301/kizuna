/** W03-1 Q8: the summary reports isolated teach-set kanji (no edge of a kind) per relation kind. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { RelationInput, RelKanjiComponent } from '../domain/relations/index.ts';
import { importRelations, relationSummaryLines } from './relations.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(HERE, '__golden__/relations-fixture.json'), 'utf8'),
) as RelationInput;

const k = (i: number) => String.fromCodePoint(0x4e00 + i);

/** 13 kanji with identical depth-1 structure and strokes (the tie case of the cap test). */
function tieCase(): RelationInput {
  const kanji = Array.from({ length: 13 }, (_, i) => ({ literal: k(i), strokes: 8, isJoyo: true }));
  const kc: RelKanjiComponent[] = kanji.flatMap(({ literal }) =>
    (['hen', 'tsukuri'] as const).map((position, j) => ({
      kanjiLiteral: literal,
      componentSlug: j === 0 ? 'a' : 'b',
      position,
      role: 'unknown',
      depth: 1,
      ord: j + 1,
    })),
  );
  const padding = Array.from({ length: 7 }, (_, i) => ({
    literal: k(100 + i),
    strokes: 1,
    isJoyo: true,
  }));
  return {
    kanji: [...kanji, ...padding],
    teachSet: kanji.map((x) => x.literal),
    components: [],
    kanjiComponents: kc,
    readings: [],
    curatedVisual: [],
  };
}

describe('isolated kanji per kind (Q8)', () => {
  it('counts the kanji that mutual top-k leaves without a visual_similar edge', () => {
    // Every pair scores 1.0; ties go to the lower code point. k0–k10 each rank the other ten in
    // their top 10, so they keep their edges; k11 and k12 are in nobody else's top 10.
    const { rows, report } = importRelations(tieCase());
    const linked = new Set(
      rows.filter((r) => r.kind === 'visual_similar').flatMap((r) => [r.fromId, r.toId]),
    );
    expect([k(11), k(12)].every((x) => !linked.has(x))).toBe(true);
    expect(report.isolated).toEqual({
      shares_component: 0,
      visual_similar: 2,
      phonetic_series: 13,
    });
  });

  it('counts the golden fixture by hand', () => {
    // shares_component: 土 士 己; visual_similar: 寺 青 静 己; phonetic_series: 未 末 土 士 己.
    expect(importRelations(fixture).report.isolated).toEqual({
      shares_component: 3,
      visual_similar: 4,
      phonetic_series: 5,
    });
  });

  it('names the isolated count on each kind line of the summary', () => {
    const lines = relationSummaryLines(importRelations(tieCase()));
    for (const [kind, n] of [
      ['shares_component', 0],
      ['visual_similar', 2],
      ['phonetic_series', 13],
    ] as const)
      expect(lines.some((l) => l.includes(`${kind}:`) && l.includes(`isolated kanji ${n};`))).toBe(
        true,
      );
  });
});
