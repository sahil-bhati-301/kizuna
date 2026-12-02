import { describe, expect, it } from 'vitest';
import { buildMatrix, renderReport, type RunRow } from './facets.js';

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
  const rows: RunRow[] = [
    { run: a!, verdict: 'pass', passRate: 0.95, p50: 7.5, p90: 9.25, catchUpRate: 0.012 },
    { run: b!, verdict: 'fail', passRate: 0.5, p50: 9.1, p90: 12.34, catchUpRate: 0.1 },
  ];
  const meta = { seed: 1, commit: 'abc1234', learners: 10, days: 30, curriculum: '0.1.1' };
  it('is deterministic and matches the golden table', () => {
    const text = renderReport(rows, meta);
    expect(renderReport(rows, meta)).toBe(text);
    expect(text.split('\n').slice(0, 9).join('\n')).toBe(
      [
        '# W04 facet experiment',
        '',
        'Seed 1 · base commit abc1234 · curriculum 0.1.1 · 10 learners x 30 days per run · goal 10 min, retention 0.90.',
        'Regenerate with `pnpm sim:facets`. 2 runs; each is the W04-3 workload gate.',
        '',
        '| # | facets | new/day | typed s | gate | pass rate | p50 min | p90 min | catch-up |',
        '|---|---|---|---|---|---|---|---|---|',
        '| 1 | launch | 5 | 6 | pass | 95.0% | 7.50 | 9.25 | 1.2% |',
        '| 2 | launch | 10 | 6 | fail | 50.0% | 9.10 | 12.34 | 10.0% |',
      ].join('\n'),
    );
    expect(text).toContain('Stub planner');
    expect(text).toContain('No real data');
  });
  it('stays within 80 lines for the full matrix', () => {
    const full = buildMatrix().map((run) => ({ ...rows[0]!, run }));
    expect(renderReport(full, meta).trimEnd().split('\n').length).toBeLessThanOrEqual(80);
  });
});
