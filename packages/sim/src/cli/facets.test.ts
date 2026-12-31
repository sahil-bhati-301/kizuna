import { describe, expect, it } from 'vitest';
import { buildMatrix, readOldFigures, renderReport, type RunRow } from './facets.js';

// W04-4 AC1, AC2: the matrix lists the expected runs; the report is deterministic.

describe('facet matrix', () => {
  const runs = buildMatrix();
  it('has 5 sets x 3 limits x 2 typed medians, numbered in order', () => {
    expect(runs).toHaveLength(30);
    expect(runs.map((r) => r.id)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect([...new Set(runs.map((r) => r.label))]).toEqual([
      'launch',
      'launch+reading_on',
      'launch+reading_kun',
      'launch+recognition',
      'launch+all3',
    ]);
    expect([...new Set(runs.map((r) => r.newLimit))]).toEqual([5, 10, 15]);
    expect([...new Set(runs.map((r) => r.typedMedianS))]).toEqual([6, 10]);
  });
  it('adds the flagged facets to the launch set', () => {
    expect(runs[0]!.facets).toEqual(['meaning', 'context', 'word_meaning']);
    expect(runs.find((r) => r.label === 'launch+all3')!.facets).toEqual([
      'meaning',
      'context',
      'word_meaning',
      'reading_on',
      'reading_kun',
      'recognition',
    ]);
  });
});

describe('report writer', () => {
  const [a, b] = buildMatrix();
  const rest = { recall: 0.66, recallWithoutStuck: 0.886, medianKanji: 662.5 };
  const rows: RunRow[] = [
    { run: a!, verdict: 'pass', passRate: 0.95, p50: 7.5, p90: 9.25, catchUpRate: 0.012, ...rest },
    { run: b!, verdict: 'fail', passRate: 0.5, p50: 9.1, p90: 12.34, catchUpRate: 0.1, ...rest },
  ];
  const old = readOldFigures(
    '| # | facets |\n|---|---|\n| 1 | launch | 5 | 6 | fail | 0.0% | 17.66 | 32.97 | 0.1% |\n',
  );
  const meta = { seed: 1, commit: 'abc1234', learners: 10, days: 30, curriculum: '0.1.1', old };
  it('is deterministic and matches the golden table', () => {
    const text = renderReport(rows, meta);
    expect(renderReport(rows, meta)).toBe(text);
    const lines = text.split('\n');
    expect(lines[0]).toBe('# W09 facet experiment');
    expect(lines.slice(5, 9)).toEqual([
      '| # | facets | new/day | typed s | gate | within time | recall | without stuck | kanji met | p50 / p90 min | old p50 / p90 | catch-up |',
      '|---|---|---|---|---|---|---|---|---|---|---|---|',
      '| 1 | launch | 5 | 6 | pass | 95.0% | 66.0% | 88.6% | 662.5 | 7.50 / 9.25 | 17.66 / 32.97 | 1.2% |',
      '| 2 | launch | 10 | 6 | fail | 50.0% | 66.0% | 88.6% | 662.5 | 9.10 / 12.34 |  | 10.0% |',
    ]);
    expect(text).toContain('No real data');
  });
  it('stays within 80 lines for the full matrix', () => {
    const full = buildMatrix().map((run) => ({ ...rows[0]!, run }));
    expect(renderReport(full, meta).trimEnd().split('\n').length).toBeLessThanOrEqual(80);
  });
});
