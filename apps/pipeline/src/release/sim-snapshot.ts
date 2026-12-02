/**
 * Simulation curriculum snapshot (W04-6): builds `content/sim/curriculum-<semver>.json.gz` from a
 * built release. Q1 a: the stand-in order is the KANJIDIC2 frequency rank (kanji without one
 * after, by school grade then stroke count, then code point); each core reading gets up to
 * WORDS_PER_READING curriculum words, the most frequent first. The real track is W10.
 * Pure: the same release gives the same bytes.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { SIM_SNAPSHOT_FORMAT, parseSimSnapshot } from '@kizuna/content';
import type { SimCoreReading, SimKanji, SimSnapshot, SimWord } from '@kizuna/content';
import type { Release } from './build.ts';
import type { Row } from './tables.ts';

export const WORDS_PER_READING = 2;
/** Same rule as the validation's curriculum words (domain/validate): these need no reading ID. */
const ALIGNED_WITHOUT_READING = new Set(['jukujikun', 'ateji']);

const rows = (r: Release, name: string): readonly Row[] => r.tables[name] ?? [];
const cp = (s: string): number => s.codePointAt(0) ?? 0;
/** Ascending; null or missing sorts last. */
const nullsLast = (a: unknown, b: unknown): number => {
  const x = typeof a === 'number' ? a : Infinity;
  const y = typeof b === 'number' ? b : Infinity;
  return x === y ? 0 : x < y ? -1 : 1;
};

export function buildSimSnapshot(release: Release, fingerprintSha256: string): SimSnapshot {
  const joyoRows = rows(release, 'kanji')
    .filter((k) => k.isJoyo === true)
    .sort(
      (a, b) =>
        nullsLast(a.freqRank, b.freqRank) ||
        nullsLast(a.grade, b.grade) ||
        nullsLast(a.strokes, b.strokes) ||
        cp(String(a.literal)) - cp(String(b.literal)),
    );
  const joyo = new Set(joyoRows.map((k) => String(k.literal)));

  // Curriculum words: common, every kanji Jōyō (so each is in the snapshot), every position
  // aligned to a reading (or a span with none).
  const byWord = new Map<number, Row[]>();
  for (const r of rows(release, 'word_kanji')) {
    const id = Number(r.wordEntSeq);
    const list = byWord.get(id);
    if (list) list.push(r);
    else byWord.set(id, [r]);
  }
  const wordRow = new Map(rows(release, 'word').map((w) => [Number(w.entSeq), w]));
  const candidates = new Map<string, { entSeq: number; freq: number }[]>(); // reading ID -> words
  const wordKanji = new Map<number, Row[]>();
  for (const [entSeq, wk] of [...byWord].sort((a, b) => a[0] - b[0])) {
    const w = wordRow.get(entSeq);
    if (w?.isCommon !== true || !wk.every((r) => joyo.has(String(r.kanjiLiteral)))) continue;
    const aligned = wk.every(
      (r) =>
        (r.readingId !== null && r.readingId !== undefined) ||
        ALIGNED_WITHOUT_READING.has(String(r.phenomenon)),
    );
    if (!aligned) continue;
    wk.sort((a, b) => Number(a.position) - Number(b.position));
    wordKanji.set(entSeq, wk);
    const freq = typeof w.freqRank === 'number' ? w.freqRank : Infinity;
    for (const id of new Set(wk.map((r) => r.readingId).filter((x) => typeof x === 'string'))) {
      const list = candidates.get(id as string);
      if (list) list.push({ entSeq, freq });
      else candidates.set(id as string, [{ entSeq, freq }]);
    }
  }

  const coreByKanji = new Map<string, Row[]>();
  for (const r of rows(release, 'reading'))
    if (r.isCore === true && (r.kind === 'on' || r.kind === 'kun')) {
      const list = coreByKanji.get(String(r.kanjiLiteral));
      if (list) list.push(r);
      else coreByKanji.set(String(r.kanjiLiteral), [r]);
    }

  const used = new Set<number>();
  const kanji: SimKanji[] = joyoRows.map((k, i) => {
    const core = (coreByKanji.get(String(k.literal)) ?? []).sort(
      (a, b) =>
        (a.kind === b.kind ? 0 : a.kind === 'on' ? -1 : 1) ||
        (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0),
    );
    const coreReadings: SimCoreReading[] = core.map((r) => {
      const words = (candidates.get(String(r.id)) ?? [])
        .sort((a, b) => nullsLast(a.freq, b.freq) || a.entSeq - b.entSeq)
        .slice(0, WORDS_PER_READING)
        .map((c) => c.entSeq);
      for (const w of words) used.add(w);
      return {
        id: String(r.id),
        kind: r.kind as 'on' | 'kun',
        kana: String(r.kana),
        isPrimaryOfKind: r.isPrimaryOfKind === true,
        words,
      };
    });
    return {
      literal: String(k.literal),
      order: i + 1,
      hasCoreOn: coreReadings.some((r) => r.kind === 'on'),
      hasCoreKun: coreReadings.some((r) => r.kind === 'kun'),
      coreReadings,
    };
  });

  const words: SimWord[] = [...used]
    .sort((a, b) => a - b)
    .map((id) => {
      const wk = wordKanji.get(id)!;
      return {
        id,
        kanji: wk.map((r) => String(r.kanjiLiteral)),
        readings: wk.map((r) => (typeof r.readingId === 'string' ? r.readingId : null)),
      };
    });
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
