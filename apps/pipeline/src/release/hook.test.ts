/** W03-4 review fix (Q10, Q11): the build passes KanjiVG's sub-element set to validation. */
import { describe, expect, it } from 'vitest';
import type { ValidationReport } from '../domain/validate/index.ts';
import { buildRelease } from './build.ts';
import type { ValidationContext } from './build.ts';
import { fixtureIo } from './fixture.ts';
import { validationHook } from './report.ts';

describe('KanjiVG sub-elements in the validation hook', () => {
  it('the build hands the kanji KanjiVG decomposes to the hook', async () => {
    let ctx: ValidationContext | undefined;
    await buildRelease(fixtureIo(), {
      validate: (_r, c) => {
        ctx = c;
        return { lines: [] };
      },
    });
    expect([...(ctx?.kanjivgDecomposed ?? [])].sort()).toEqual(['日', '本', '生'].sort());
  });

  it('a kanji whose KanjiVG rows are missing from the release, not dropped, fails', async () => {
    const { release } = await buildRelease(fixtureIo());
    const without = {
      ...release,
      tables: {
        ...release.tables,
        kanji_component: release.tables.kanji_component!.filter((r) => r.kanjiLiteral !== '生'),
      },
    };
    let seen: ValidationReport | undefined;
    const hook = validationHook({
      strokeSvgs: new Set(['日', '本', '生']),
      previous: null,
      onReport: (r) => {
        seen = r;
      },
    });
    await hook(without, { dropped: [], kanjivgDecomposed: new Set(['日', '本', '生']) });
    expect(seen?.kanjiFailures.find((f) => f.kanji === '生')?.rules).toContain('decomposition');
    expect(seen?.atomic).toBe(0);
  });
});
