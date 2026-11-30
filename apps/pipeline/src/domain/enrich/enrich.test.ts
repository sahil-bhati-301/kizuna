import { describe, expect, it } from 'vitest';
import { enrichReadings } from './index.ts';
import type { EnrichReading, EnrichRow } from './index.ts';

const r = (id: string, isJoyo = true): EnrichReading => {
  const [kanjiLiteral, kind] = id.split(':') as [string, string];
  return { id, kanjiLiteral, kind, isJoyo };
};
const row = (wordEntSeq: number, readingId: string | null, phenomenon = 'regular'): EnrichRow => ({
  wordEntSeq,
  readingId,
  phenomenon,
});
const run = (readings: EnrichReading[], rows: EnrichRow[], common: number[]) =>
  enrichReadings({ readings, rows, commonWords: new Set(common) });
const by = (res: ReturnType<typeof run>, id: string) => res.readings.find((x) => x.id === id)!;

describe('usage_weight (Q1 a)', () => {
  it('is the reading share of the kanji rows, unweighted', () => {
    const res = run(
      [r('生:on:せい'), r('生:on:しょう')],
      [row(1, '生:on:せい'), row(2, '生:on:せい'), row(3, '生:on:しょう')],
      [],
    );
    expect(by(res, '生:on:せい').usageWeight).toBeCloseTo(2 / 3);
    expect(by(res, '生:on:しょう').usageWeight).toBeCloseTo(1 / 3);
  });
  it('is 0 for a reading no word uses, and 0 everywhere when nothing is used', () => {
    const res = run([r('生:on:せい'), r('生:on:しょう')], [row(1, '生:on:せい')], []);
    expect(by(res, '生:on:しょう').usageWeight).toBe(0);
    expect(run([r('生:on:せい')], [], []).readings[0]!.usageWeight).toBe(0);
  });
  it('counts rendaku and sokuon rows, but not irregular or jukujikun', () => {
    const res = run(
      [r('生:on:せい'), r('生:on:しょう')],
      [
        row(1, '生:on:せい', 'rendaku'),
        row(2, '生:on:しょう', 'sokuon'),
        row(3, '生:on:せい', 'irregular'),
        row(4, '生:on:せい', 'jukujikun'),
        row(5, null, 'jukujikun'),
      ],
      [],
    );
    expect(by(res, '生:on:せい').usageWeight).toBe(0.5);
    expect(by(res, '生:on:しょう').usageWeight).toBe(0.5);
  });
});

describe('counting rules', () => {
  it('counts rows per position: 人人 adds 2', () => {
    const res = run(
      [r('人:on:じん'), r('人:on:にん')],
      [row(1, '人:on:じん'), row(1, '人:on:じん'), row(2, '人:on:にん')],
      [],
    );
    expect(by(res, '人:on:じん').usageWeight).toBeCloseTo(2 / 3);
  });
  it('includes non-Jōyō readings in the denominator', () => {
    const res = run(
      [r('生:on:せい'), r('生:on:じょう', false)],
      [row(1, '生:on:せい'), row(2, '生:on:じょう')],
      [],
    );
    expect(by(res, '生:on:せい').usageWeight).toBe(0.5);
  });
  it('counts an ateji row that names a reading, and it can make the reading core', () => {
    const res = run([r('生:on:せい')], [row(1, '生:on:せい', 'ateji')], [1]);
    expect(res.readings[0]!.usageWeight).toBe(1);
    expect(res.readings[0]!.isCore).toBe(true);
  });
});

describe('is_core', () => {
  const readings = [r('生:on:せい'), r('生:on:しょう'), r('生:on:じょう', false)];
  const rows = [row(1, '生:on:せい'), row(2, '生:on:しょう'), row(3, '生:on:じょう')];
  it('needs a Jōyō reading and a common word', () => {
    const res = run(readings, rows, [1, 3]);
    expect(by(res, '生:on:せい').isCore).toBe(true);
    expect(by(res, '生:on:しょう').isCore).toBe(false); // word 2 is not common
    expect(by(res, '生:on:じょう').isCore).toBe(false); // not Jōyō
  });
  it('is not earned by an irregular or jukujikun row', () => {
    const res = run([r('生:on:せい')], [row(1, '生:on:せい', 'irregular')], [1]);
    expect(res.readings[0]!.isCore).toBe(false);
  });
});

describe('is_primary_of_kind (Q2 a)', () => {
  it('picks the heaviest core reading of the kind, ties by lowest ID', () => {
    const res = run(
      [r('日:on:にち'), r('日:on:じつ'), r('日:kun:ひ')],
      [row(1, '日:on:にち'), row(2, '日:on:じつ'), row(3, '日:kun:ひ')],
      [1, 2, 3],
    );
    expect(by(res, '日:on:じつ').isPrimaryOfKind).toBe(true);
    expect(by(res, '日:on:にち').isPrimaryOfKind).toBe(false);
    expect(by(res, '日:kun:ひ').isPrimaryOfKind).toBe(true);
    expect(res.report.tieBreaks).toEqual([
      {
        kanjiLiteral: '日',
        kind: 'on',
        chosen: '日:on:じつ',
        candidates: ['日:on:じつ', '日:on:にち'],
      },
    ]);
  });
  it('prefers weight over ID, and never picks a non-core reading', () => {
    const res = run(
      [r('人:on:じん'), r('人:on:にん'), r('人:on:しん')],
      [row(1, '人:on:にん'), row(2, '人:on:にん'), row(3, '人:on:じん'), row(4, '人:on:しん')],
      [1, 3],
    );
    expect(by(res, '人:on:にん').isPrimaryOfKind).toBe(true);
    expect(by(res, '人:on:しん').isPrimaryOfKind).toBe(false);
  });
  it('is never set for nanori', () => {
    const res = run([r('生:nanori:お')], [row(1, '生:nanori:お')], [1]);
    expect(res.readings[0]!.isPrimaryOfKind).toBe(false);
  });
});

describe('report', () => {
  it('lists a Jōyō kanji and kind with Jōyō readings but no core reading', () => {
    const res = run(
      [r('生:on:せい'), r('生:kun:なま'), r('生:kun:は.える', false), r('鬱:on:うつ', false)],
      [row(1, '生:on:せい')],
      [1],
    );
    expect(res.report.missingCore).toEqual([{ kanjiLiteral: '生', kind: 'kun' }]);
  });
  it('does not depend on input order', () => {
    const readings = [r('生:on:せい'), r('日:on:にち'), r('生:kun:なま')];
    const rows = [row(1, '生:on:せい'), row(2, '日:on:にち')];
    expect(run(readings, rows, [1, 2])).toEqual(
      run([...readings].reverse(), [...rows].reverse(), [2, 1]),
    );
  });
});
