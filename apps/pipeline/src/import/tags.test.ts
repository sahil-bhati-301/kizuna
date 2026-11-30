/** W03-2 golden: 持 待 特 生 日 and the words 日本, 生活, 日々, byte-compared. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { TagInput } from '../domain/tags/index.ts';
import { importTags, serialiseTags, tagSummaryLines } from './tags.ts';

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), '__golden__/tags-import.json');

const comp = (kanjiLiteral: string, componentSlug: string, position: string, role: string) => ({
  kanjiLiteral,
  componentSlug,
  position,
  role,
});
const rd = (id: string, okurigana: string | null = null, isCore = true) => {
  const [kanjiLiteral, kind] = id.split(':') as [string, string];
  return { id, kanjiLiteral, kind, okurigana, isCore };
};
const input: TagInput = {
  kanji: [
    { literal: '持', strokes: 9, radicalNumber: 64, grade: 3 },
    { literal: '待', strokes: 9, radicalNumber: 60, grade: 3 },
    { literal: '特', strokes: 10, radicalNumber: 93, grade: 4 },
    { literal: '生', strokes: 5, radicalNumber: 100, grade: 1 },
    { literal: '日', strokes: 4, radicalNumber: 72, grade: 1 },
  ],
  radicals: [
    { number: 60, literal: '彳' },
    { number: 64, literal: '手' },
    { number: 72, literal: '日' },
    { number: 93, literal: '牛' },
    { number: 100, literal: '生' },
  ],
  kanjiComponents: [
    comp('持', '扌', 'hen', 'semantic'),
    comp('持', '寺', 'tsukuri', 'phonetic'),
    comp('持', '土', 'kanmuri', 'unknown'),
    comp('持', '寸', 'ashi', 'unknown'),
    comp('待', '彳', 'hen', 'semantic'),
    comp('待', '寺', 'tsukuri', 'phonetic'),
    comp('待', '土', 'kanmuri', 'unknown'),
    comp('待', '寸', 'ashi', 'unknown'),
    comp('特', '牛', 'hen', 'semantic'),
    comp('特', '寺', 'tsukuri', 'phonetic'),
    comp('特', '土', 'kanmuri', 'unknown'),
    comp('特', '寸', 'ashi', 'unknown'),
    comp('生', '生', 'none', 'unknown'),
    comp('生', '土', 'unknown', 'unknown'),
    comp('日', '日', 'none', 'unknown'),
  ],
  readings: [
    rd('持:on:じ'),
    rd('持:kun:も.つ', 'つ'),
    rd('待:on:たい'),
    rd('待:kun:ま.つ', 'つ'),
    rd('特:on:とく'),
    rd('生:on:せい'),
    rd('生:on:しょう'),
    rd('生:kun:い.きる', 'きる'),
    rd('生:kun:なま', null, false),
    rd('生:nanori:お', null, false),
    rd('日:on:にち'),
    rd('日:on:じつ'),
    rd('日:kun:ひ'),
  ],
  wordKanji: [
    { wordEntSeq: 1464530, readingId: '日:on:にち', phenomenon: 'regular' },
    { wordEntSeq: 1464530, readingId: null, phenomenon: 'irregular' },
    { wordEntSeq: 1380100, readingId: '生:on:せい', phenomenon: 'regular' },
    { wordEntSeq: 1380100, readingId: null, phenomenon: 'irregular' },
    { wordEntSeq: 1464550, readingId: '日:kun:ひ', phenomenon: 'rendaku' },
    { wordEntSeq: 1464550, readingId: '生:kun:い.きる', phenomenon: 'regular' },
  ],
};

const run = (i = input) => serialiseTags(importTags(i));

describe('feature tag import (W03-2 AC 4)', () => {
  it('matches the reviewed golden file byte for byte', () => {
    if (!existsSync(GOLDEN) && process.env['UPDATE_GOLDEN']) writeFileSync(GOLDEN, run());
    expect(readFileSync(GOLDEN, 'utf8')).toBe(run());
  });
  it('gives identical output for shuffled input', () => {
    const rev = <T>(a: readonly T[]) => [...a].reverse();
    expect(
      run({
        ...input,
        kanji: rev(input.kanji),
        kanjiComponents: rev(input.kanjiComponents),
        readings: rev(input.readings),
        wordKanji: rev(input.wordKanji),
      }),
    ).toBe(run());
  });
  it('lists a count per tag family', () => {
    const lines = tagSummaryLines(importTags(input));
    expect(lines).toContain('tags okurigana: 3');
    expect(lines).toContain('tags strokes: 5');
  });
});
