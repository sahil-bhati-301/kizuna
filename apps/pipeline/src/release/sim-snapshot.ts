/**
 * Simulation curriculum snapshot (W04-6): builds `content/sim/curriculum-<semver>.json.gz` from a
 * built release. The order and the look-alikes are those of the app's own track (`defaultTrack` in
 * drills, W10-1), and the words are its `curriculumWords`, in the same order (W10-2); each core
 * reading names its first WORDS_PER_READING.
 * Pure: the same release gives the same bytes.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { SIM_SNAPSHOT_FORMAT, buildReleaseIndex, parseSimSnapshot } from '@kizuna/content';
import type {
  ReleaseIndex,
  ReleaseRows,
  SimCoreReading,
  SimKanji,
  SimSnapshot,
  SimWord,
} from '@kizuna/content';
import { curriculumWords, defaultTrack } from '@kizuna/drills';
import type { Release } from './build.ts';
import type { Row } from './tables.ts';

export const WORDS_PER_READING = 2;

const rows = (r: Release, name: string): readonly Row[] => r.tables[name] ?? [];

/** What the app's curriculum reads of a built release, as the app sees it. */
function indexOf(release: Release): ReleaseIndex {
  const table = <T extends keyof ReleaseRows>(name: string) =>
    // Copies, because the index freezes its rows.
    rows(release, name).map((r) => ({ ...r })) as unknown as ReleaseRows[T];
  return buildReleaseIndex(
    { semver: release.manifest.semver, contentSha256: '' },
    {
      radical: [],
      kanji: table<'kanji'>('kanji'),
      component: table<'component'>('component'),
      kanjiComponent: table<'kanjiComponent'>('kanji_component'),
      reading: table<'reading'>('reading'),
      word: table<'word'>('word'),
      wordKanji: table<'wordKanji'>('word_kanji'),
      relation: table<'relation'>('relation'),
      featureTag: [],
      itemKeyword: [],
      idRedirect: [],
    },
  );
}

/** The app's track. Throws if the parts form a loop, with which the app could plan no session. */
export const trackOf = (release: Release): ReturnType<typeof defaultTrack> =>
  defaultTrack(indexOf(release));

export function buildSimSnapshot(release: Release, fingerprintSha256: string): SimSnapshot {
  const index = indexOf(release);
  const track = defaultTrack(index);
  const curriculum = curriculumWords(index);
  /** The kanji of each of these words, by position. */
  const wordKanji = new Map<number, Row[]>(curriculum.map((w) => [Number(w.itemId), []]));
  for (const r of rows(release, 'word_kanji')) wordKanji.get(Number(r.wordEntSeq))?.push(r);
  for (const own of wordKanji.values()) own.sort((a, b) => Number(a.position) - Number(b.position));

  const coreByKanji = new Map<string, Row[]>();
  for (const r of rows(release, 'reading'))
    if (r.isCore === true && (r.kind === 'on' || r.kind === 'kun')) {
      const list = coreByKanji.get(String(r.kanjiLiteral));
      if (list) list.push(r);
      else coreByKanji.set(String(r.kanjiLiteral), [r]);
    }

  /** By reading, the most frequent first. */
  const wordsByReading = new Map<unknown, number[]>();
  for (const [id, own] of wordKanji)
    for (const reading of new Set(own.map((r) => r.readingId)))
      wordsByReading.set(reading, [...(wordsByReading.get(reading) ?? []), id]);

  const kanji: SimKanji[] = track.map((k, i) => {
    const core = (coreByKanji.get(k.literal) ?? []).sort(
      (a, b) =>
        (a.kind === b.kind ? 0 : a.kind === 'on' ? -1 : 1) ||
        (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0),
    );
    const coreReadings: SimCoreReading[] = core.map((r) => {
      const words = (wordsByReading.get(r.id) ?? []).slice(0, WORDS_PER_READING);
      return {
        id: String(r.id),
        kind: r.kind as 'on' | 'kun',
        kana: String(r.kana),
        isPrimaryOfKind: r.isPrimaryOfKind === true,
        words,
      };
    });
    return {
      literal: k.literal,
      order: i + 1,
      ...(k.lookAlikes.length > 0 && { lookAlikes: k.lookAlikes }),
      hasCoreOn: coreReadings.some((r) => r.kind === 'on'),
      hasCoreKun: coreReadings.some((r) => r.kind === 'kun'),
      coreReadings,
    };
  });

  const words = [...wordKanji].map(([id, own]): SimWord => ({
    id,
    kanji: own.map((r) => String(r.kanjiLiteral)),
    readings: own.map((r) => (typeof r.readingId === 'string' ? r.readingId : null)),
  }));
  return {
    format: SIM_SNAPSHOT_FORMAT,
    release: { semver: release.manifest.semver, fingerprintSha256 },
    kanji,
    words,
  };
}

/** One kanji or word per line, so a diff of two snapshots reads. Same snapshot, same bytes. */
export function simSnapshotJson(s: SimSnapshot): string {
  const line = (v: unknown) => `\n${JSON.stringify(v)}`;
  return (
    `{"format":${JSON.stringify(s.format)},"release":${JSON.stringify(s.release)},` +
    `"kanji":[${s.kanji.map(line).join(',')}\n],"words":[${s.words.map(line).join(',')}\n]}\n`
  );
}

export function simSnapshotGz(s: SimSnapshot): Buffer {
  return gzipSync(Buffer.from(simSnapshotJson(s)), { level: 9 });
}

export function parseSimSnapshotGz(bytes: Uint8Array): SimSnapshot {
  return parseSimSnapshot(JSON.parse(gunzipSync(bytes).toString('utf8')));
}
