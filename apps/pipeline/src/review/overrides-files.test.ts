import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { provenanceFor } from '../import/index.ts';
import { loadOverrides, writeReviewOverrides } from './overrides-files.ts';

const items = [
  {
    id: 'strokes:U+6301',
    check: 'strokes' as const,
    kanji: '持',
    freqRank: null,
    evidence: { kanjidic2: 10 },
    suggested: { field: 'strokes', value: 9 },
  },
];
const decisions = `decisions:
  - id: strokes:U+6301
    decision: accept
    reason: Nine strokes
    author: owner
    evidence: { kanjidic2: 10 }
`;

describe('review:apply (AC 3)', () => {
  it('writes review.yaml with reason, author and evidence; a re-run changes nothing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ovr-'));
    const first = await writeReviewOverrides(dir, decisions, items);
    expect(first).toMatchObject({ written: true, count: 1 });
    const text = await readFile(join(dir, 'review.yaml'), 'utf8');
    expect(text).toContain('reason: Nine strokes');
    expect(text).toContain('author: owner');
    expect(text).toContain('kanjidic2: 10');
    expect((await writeReviewOverrides(dir, decisions, items)).written).toBe(false);
    expect(await readFile(join(dir, 'review.yaml'), 'utf8')).toBe(text);
    // The generated file loads as valid overrides, alongside a hand-written one.
    await writeFile(join(dir, 'hand.yaml'), 'overrides: []\n');
    expect(await loadOverrides(dir)).toHaveLength(1);
  });
  it('names the file when a load fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ovr-'));
    await writeFile(join(dir, 'bad.yaml'), 'overrides:\n  - id: x\n');
    await expect(loadOverrides(dir)).rejects.toThrow('bad.yaml: entry x is missing "reason"');
  });
});

describe('provenanceFor (AC 4)', () => {
  const lock = [
    {
      id: 'kanjidic2',
      url: 'https://x',
      version: '2026-331',
      fetched: 'd',
      file: 'f',
      sha256: 'a',
      license: 'CC BY-SA 4.0',
    },
  ];
  it('takes source, version and licence from the lock entry', () => {
    expect(provenanceFor(lock, 'kanjidic2')).toEqual({
      source: 'kanjidic2',
      sourceVersion: '2026-331',
      license: 'CC BY-SA 4.0',
    });
    expect(() => provenanceFor(lock, 'nope')).toThrow('nope is not pinned');
  });
});
