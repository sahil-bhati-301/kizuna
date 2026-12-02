/** W04-5: overrides in the manifest, tag counts in the summary, readings that gained is_core. */
import { describe, expect, it } from 'vitest';
import { coreGained, diffReleases, fingerprint } from '../domain/diff/index.ts';
import {
  overrideCountLine,
  overrideSummaryLines,
  validateOverrideDocument,
} from '../domain/overrides/index.ts';
import { buildRelease } from './build.ts';
import { fixtureIo } from './fixture.ts';
import { diffJson, diffSummaryLines } from './report.ts';
import { summaryText } from './serialise.ts';

describe('Gate 0 release content', () => {
  it('lists every applied override in the manifest, sorted by ID', async () => {
    const { release } = await buildRelease(fixtureIo());
    expect(release.manifest.overrides).toEqual([
      { id: 'grade:U+672C', file: 'fixture.yaml', author: 'owner', table: 'kanji' },
    ]);
  });

  it('reports tag counts per family and keeps the override list out of the summary', async () => {
    const { release, reportLines } = await buildRelease(fixtureIo());
    const text = summaryText(release, reportLines);
    expect(text).toMatch(/^tags position: \d+$/m);
    expect(text).toMatch(/^tags strokes: \d+$/m);
    expect(text).toMatch(/^overrides applied: 1 \(1 changed rows\)$/m);
    expect(text).not.toMatch(/grade:U\+672C/);
  });

  it('accepts isCore and isPrimaryOfKind as set fields on readings', () => {
    const [o] = validateOverrideDocument(
      {
        overrides: [
          {
            id: 'gate0-core:U+4E32',
            target: { table: 'readings', key: { id: '串:kun:くし' } },
            op: 'set',
            field: 'isCore',
            value: true,
            reason: 'Q1 a',
            author: 'owner',
          },
        ],
      },
      'gate0-core.yaml',
    );
    expect(o?.change).toMatchObject({ op: 'set', field: 'isCore', value: true });
  });

  it('lists readings that gained is_core, not new or already-core ones', async () => {
    const { release } = await buildRelease(fixtureIo());
    const before = fingerprint(release);
    const readings = release.tables.reading!;
    const target = readings.find((r) => r.isCore !== true)!;
    const after = fingerprint({
      ...release,
      tables: {
        ...release.tables,
        reading: readings.map((r) => (r === target ? { ...r, isCore: true } : r)),
      },
    });
    expect(coreGained(before, after)).toEqual([target.id]);
    expect(coreGained(after, before)).toEqual([]);
    expect(coreGained(before, before)).toEqual([]);
    const diff = diffReleases(before, after);
    expect(diffJson(diff, [String(target.id)])).toContain(`"coreGained"`);
    expect(diffJson(diff)).not.toContain('coreGained');
    expect(diffSummaryLines(diff, [String(target.id)]).at(-1)).toBe(
      'readings that gained is_core: 1 (see diff.json)',
    );
  });

  it('the summary count line is the one the helper puts first', () => {
    const applied = [
      { id: 'a', file: 'f.yaml', author: 'owner', table: 'kanji', changed: true },
      { id: 'b', file: 'f.yaml', author: 'owner', table: 'kanji', changed: false },
    ];
    expect(overrideCountLine(applied)).toBe('overrides applied: 2 (1 changed rows)');
    expect(overrideSummaryLines(applied)[0]).toBe(overrideCountLine(applied));
  });
});
