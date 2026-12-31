/** W04-6, W10-2: order and word selection on the fixture release, schema check, golden, committed file. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildReleaseIndex, parseSimSnapshot, type ReleaseRows } from '@kizuna/content';
import { curriculumWords } from '@kizuna/drills';
import { CURRENT_RELEASE_SEMVER, buildRelease } from './build.ts';
import type { Release } from './build.ts';
import { fixtureIo } from './fixture.ts';
import {
  buildSimSnapshot,
  parseSimSnapshotGz,
  simSnapshotGz,
  simSnapshotJson,
} from './sim-snapshot.ts';

const here = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(here, '__golden__/sim-snapshot-fixture.txt');
const root = join(here, '../../../..');
const FP = 'f'.repeat(64);

async function fixtureRelease(): Promise<Release> {
  return (await buildRelease(fixtureIo())).release;
}
const withRows = (r: Release, name: string, extra: Record<string, unknown>[]): Release => ({
  ...r,
  tables: { ...r.tables, [name]: [...(r.tables[name] ?? []), ...extra] },
});

const READING_ID = '日:on:にち';
/** The fixture plus five synthetic words on 日:on:にち: three candidates, one uncommon, one with 猫. */
async function syntheticRelease(): Promise<Release> {
  const r = await fixtureRelease();
  const reading = r.tables.reading!.map((x) => (x.id === READING_ID ? { ...x, isCore: true } : x));
  const mk = (entSeq: number, freqRank: number, isCommon = true) => ({
    entSeq,
    headword: '日',
    kana: 'にち',
    altForms: [],
    senses: [],
    freqRank,
    isCommon,
    jlptApprox: null,
  });
  const wk = (entSeq: number, kanji = '日') => ({
    wordEntSeq: entSeq,
    position: 0,
    kanjiLiteral: kanji,
    readingId: READING_ID,
    surfaceKana: 'にち',
    phenomenon: 'regular',
  });
  const x = withRows({ ...r, tables: { ...r.tables, reading } }, 'word', [
    mk(10, 30),
    mk(11, 10),
    mk(12, 20),
    mk(13, 1, false),
    mk(14, 1),
  ]);
  return withRows(x, 'word_kanji', [wk(10), wk(11), wk(12), wk(13), wk(14, '猫')]);
}

describe('sim snapshot', () => {
  it('has the order of the app’s track: by frequency rank, then grade and code unit; unranked after', async () => {
    const r = await fixtureRelease();
    const kanji = r.tables.kanji!.map((k) =>
      k.literal === '生' ? { ...k, freqRank: 5 } : k.literal === '本' ? { ...k, freqRank: 2 } : k,
    );
    const s = buildSimSnapshot({ ...r, tables: { ...r.tables, kanji } }, FP);
    expect(s.kanji.map((k) => k.literal)).toEqual(['本', '生', '日']);
    expect(s.kanji.map((k) => k.order)).toEqual([1, 2, 3]);
    // Unranked: grade 1 (日, 生) before grade 2 (本, set by the fixture override).
    const t = buildSimSnapshot(r, FP);
    expect(t.kanji.map((k) => k.literal)).toEqual(['日', '生', '本']);
  });

  it('records core readings, core on/kun flags and the release identity', async () => {
    const s = buildSimSnapshot(await fixtureRelease(), FP);
    expect(s.release).toEqual({ semver: '0.1.0', fingerprintSha256: FP });
    const nichi = s.kanji.find((k) => k.literal === '日')!;
    expect(nichi.coreReadings.every((c) => c.kind === 'on' || c.kind === 'kun')).toBe(true);
    expect(nichi.hasCoreOn).toBe(nichi.coreReadings.some((c) => c.kind === 'on'));
    expect(nichi.hasCoreKun).toBe(nichi.coreReadings.some((c) => c.kind === 'kun'));
  });

  it('keeps only common words whose kanji are all in the snapshot, at most 2 per reading', async () => {
    const s = buildSimSnapshot(await syntheticRelease(), FP);
    const core = s.kanji
      .find((k) => k.literal === '日')!
      .coreReadings.find((c) => c.id === READING_ID);
    expect(core).toBeDefined();
    expect(core!.words).toEqual([11, 12]); // frequency order, capped at 2; 10 is third
    const ids = new Set(s.words.map((w) => w.id));
    expect(ids.has(13)).toBe(false); // not common
    expect(ids.has(14)).toBe(false); // has a kanji outside the snapshot
  });

  it("has the words of the app's curriculum, in its order (W10-2)", async () => {
    const base = await syntheticRelease();
    // Another 日本, in which 本 has no reading of its own, as 語 in 物語.
    const word = { ...base.tables.word![0]!, entSeq: 15, headword: '日本', freqRank: 5 };
    const use = (position: number, kanjiLiteral: string, readingId: string | null) => ({
      ...{ wordEntSeq: 15, position, kanjiLiteral, readingId },
      ...{ surfaceKana: null, phenomenon: 'regular' },
    });
    const r = withRows(withRows(base, 'word', [{ ...word, isCommon: true }]), 'word_kanji', [
      use(1, '本', null),
      use(0, '日', READING_ID),
    ]);
    const table = (name: string) => r.tables[name]!.map((row) => ({ ...row }));
    const index = buildReleaseIndex({ semver: '0.1.0', contentSha256: '' }, {
      ...{ radical: [], component: [], kanjiComponent: [], relation: [], featureTag: [] },
      ...{ itemKeyword: [], idRedirect: [], kanji: table('kanji'), reading: table('reading') },
      ...{ word: table('word'), wordKanji: table('word_kanji') },
    } as unknown as ReleaseRows);
    const { words, kanji } = buildSimSnapshot(r, FP);
    expect(words.map((w) => w.id)).toEqual([1, 15, 11]);
    expect(words.map((w) => String(w.id))).toEqual(curriculumWords(index).map((w) => w.itemId));
    expect(words.map((w) => [...new Set(w.kanji)].sort())).toEqual(
      curriculumWords(index).map((w) => [...w.kanji].sort()),
    );
    expect(kanji.find((k) => k.literal === '日')!.coreReadings[0]!.words).toEqual([15, 11]);
  });

  it('rejects a snapshot with a word whose kanji are missing', async () => {
    const s = buildSimSnapshot(await fixtureRelease(), FP);
    const bad = JSON.parse(simSnapshotJson(s)) as { words: unknown[] };
    bad.words.push({ id: 99, kanji: ['猫'], readings: [null] });
    expect(() => parseSimSnapshot(bad)).toThrow(/not in the snapshot/);
    const alone = JSON.parse(simSnapshotJson(s)) as { kanji: object[] };
    alone.kanji[0] = { ...alone.kanji[0], lookAlikes: ['猫'] };
    expect(() => parseSimSnapshot(alone)).toThrow(/unknown look-alike 猫/);
    expect(() => parseSimSnapshot({ format: 'x' })).toThrow(/format/);
  });

  it('gives the same bytes twice and round-trips through the schema', async () => {
    const r = await fixtureRelease();
    const a = simSnapshotGz(buildSimSnapshot(r, FP));
    const b = simSnapshotGz(buildSimSnapshot(r, FP));
    expect(a.equals(b)).toBe(true);
    expect(parseSimSnapshotGz(a)).toEqual(buildSimSnapshot(r, FP));
  });

  it('matches the golden fixture snapshot byte for byte', async () => {
    const text = simSnapshotJson(buildSimSnapshot(await syntheticRelease(), FP));
    if (!existsSync(GOLDEN)) writeFileSync(GOLDEN, text);
    expect(text).toBe(readFileSync(GOLDEN, 'utf8'));
  });
});

describe('committed snapshot', () => {
  const file = join(root, `content/sim/curriculum-${CURRENT_RELEASE_SEMVER}.json.gz`);
  it('loads, is under 1 MB and names the release and its fingerprint', () => {
    const bytes = readFileSync(file);
    expect(bytes.length).toBeLessThan(1_000_000);
    const s = parseSimSnapshotGz(bytes);
    expect(s.kanji).toHaveLength(2136);
    expect(s.release.semver).toBe(CURRENT_RELEASE_SEMVER);
    const fp = readFileSync(
      join(root, `content/releases/${CURRENT_RELEASE_SEMVER}/fingerprint.json.gz`),
    );
    expect(s.release.fingerprintSha256).toBe(createHash('sha256').update(fp).digest('hex'));
    // W10-1: the track of the app, with the look-alikes.
    expect(s.kanji.slice(0, 5).map((k) => k.literal)).toEqual(['日', '一', '三', '王', '玉']);
    expect(s.kanji.find((k) => k.literal === '未')!.lookAlikes).toEqual(['本', '末']);
    for (const k of s.kanji) {
      expect(k.hasCoreOn).toBe(k.coreReadings.some((c) => c.kind === 'on'));
      for (const c of k.coreReadings) expect(c.words.length).toBeLessThanOrEqual(2);
    }
    // 物語 (`ent_seq` 1502480 in JMdict): 語 has no reading of its own there (W10-2).
    const story = s.words.find((w) => w.id === 1502480);
    expect(story?.kanji).toEqual(['物', '語']);
    // By frequency, and not by number: 子供, 七, 足, 百.
    expect(s.words.slice(0, 4).map((w) => w.id)).toEqual([1307850, 1319210, 1404630, 1488000]);
  });
});
