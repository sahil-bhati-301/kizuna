/** W02-6 golden: 生, 日, 人, 行 enriched from a small aligned fixture, byte-compared. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { WordKanjiRow } from '../domain/furigana/index.ts';
import type { ReadingRow } from '../domain/kanjidic/index.ts';
import { importEnrichment, serialiseEnrichment } from './enrich.ts';

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), '__golden__/enrich-import.json');
const PROV = { source: 'kanjidic2', sourceVersion: '2026-331', license: 'CC BY-SA 4.0' };

const reading = (id: string, isJoyo = true): ReadingRow => {
  const [kanjiLiteral, kind, text] = id.split(':') as [string, 'on' | 'kun' | 'nanori', string];
  const [kana, okurigana = null] = text.split('.');
  return { id, kanjiLiteral, kind, kana: kana!, okurigana, isJoyo, ...PROV };
};
const readings = [
  '生:on:せい',
  '生:on:しょう',
  '生:kun:い.きる',
  '生:kun:なま',
  '生:kun:は.える',
  '生:nanori:お',
  '日:on:にち',
  '日:on:じつ',
  '日:kun:ひ',
  '日:kun:か',
  '人:on:じん',
  '人:on:にん',
  '人:kun:ひと',
  '行:on:こう',
  '行:on:ぎょう',
  '行:on:あん',
  '行:kun:い.く',
  '行:kun:おこな.う',
].map((id) => reading(id));

const row = (
  wordEntSeq: number,
  kanjiLiteral: string,
  readingId: string | null,
  phenomenon: WordKanjiRow['phenomenon'] = 'regular',
): WordKanjiRow => ({
  wordEntSeq,
  position: 0,
  kanjiLiteral,
  readingId,
  surfaceKana: null,
  phenomenon,
  ...PROV,
});
const rows = [
  row(1, '生', '生:on:せい'),
  row(2, '生', '生:on:せい'),
  row(3, '生', '生:on:せい'),
  row(4, '生', '生:on:しょう'),
  row(5, '生', '生:kun:なま'),
  row(6, '生', '生:kun:い.きる', 'irregular'),
  row(7, '生', null, 'jukujikun'),
  row(8, '日', '日:on:にち'),
  row(9, '日', '日:on:じつ'),
  row(10, '日', '日:kun:ひ'),
  row(11, '人', '人:on:じん'),
  row(12, '人', '人:on:じん'),
  row(13, '人', '人:on:にん'),
  row(14, '人', '人:kun:ひと'),
  row(15, '行', '行:on:こう'),
  row(16, '行', '行:on:こう'),
  row(17, '行', '行:on:ぎょう'),
  row(18, '行', '行:on:あん', 'rendaku'),
  row(19, '行', '行:kun:い.く'),
  row(20, '行', '行:kun:おこな.う'),
];
const NOT_COMMON = new Set([4, 5, 14, 17]);
const words = rows.map((r) => ({ entSeq: r.wordEntSeq, isCommon: !NOT_COMMON.has(r.wordEntSeq) }));

const run = (rs = readings, ws = rows) =>
  serialiseEnrichment(importEnrichment({ readings: rs, rows: ws, words }));

describe('reading enrichment import (W02-6 AC 4)', () => {
  it('matches the reviewed golden file byte for byte', () => {
    if (!existsSync(GOLDEN) && process.env['UPDATE_GOLDEN']) writeFileSync(GOLDEN, run());
    expect(readFileSync(GOLDEN, 'utf8')).toBe(run());
  });
  it('gives identical output for shuffled input', () => {
    expect(run([...readings].reverse(), [...rows].reverse())).toBe(run());
  });
});
