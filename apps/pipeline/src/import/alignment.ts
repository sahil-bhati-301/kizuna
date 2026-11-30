/**
 * JmdictFurigana alignment import (W02-3 AC 1-6): parse the furigana text, align each loaded
 * word's headword, return sorted word_kanji rows plus the report. `importAlignmentFiles` adds the
 * I/O for the full-file smoke run.
 */
import { readFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createGunzip, gunzipSync } from 'node:zlib';
import { alignWords, parseJmdictFurigana } from '../domain/furigana/index.ts';
import type {
  AlignReading,
  AlignResult,
  AlignWord,
  JmdictVersions,
  Provenance,
  WordKanjiRow,
} from '../domain/furigana/index.ts';
import { importKanjidic } from './index.ts';
import { importJmdictFile } from './jmdict.ts';
import { stringify } from './json.ts';

export interface AlignmentInput {
  readonly words: readonly AlignWord[];
  /** The JmdictFurigana file as text (BOM allowed). */
  readonly furigana: string;
  readonly kanji: readonly { readonly literal: string }[];
  readonly readings: readonly AlignReading[];
  readonly provenance: Provenance;
  readonly jmdictVersions: JmdictVersions;
}

export type AlignmentImportResult = AlignResult;

export async function importAlignment(input: AlignmentInput): Promise<AlignmentImportResult> {
  return alignWords({ ...input, furigana: parseJmdictFurigana(input.furigana) });
}

const ROW_KEYS = [
  'wordEntSeq',
  'position',
  'kanjiLiteral',
  'readingId',
  'surfaceKana',
  'phenomenon',
  'source',
  'sourceVersion',
  'license',
] as const satisfies readonly (keyof WordKanjiRow)[];

const ref = (w: { wordEntSeq: number; headword: string; kana: string }) => ({
  wordEntSeq: w.wordEntSeq,
  headword: w.headword,
  kana: w.kana,
});

/** JSON with a fixed key order and a trailing newline: byte-stable for the same inputs. */
export function serialiseAlignment(result: AlignmentImportResult): string {
  const rows = [...result.rows]
    .sort((a, b) => a.wordEntSeq - b.wordEntSeq || a.position - b.position)
    .map((r) => {
      const out: Record<string, unknown> = {};
      for (const k of ROW_KEYS) out[k] = r[k];
      return out;
    });
  const r = result.report;
  return `${stringify({
    rows,
    report: {
      jmdictVersions: { furigana: r.jmdictVersions.furigana, ours: r.jmdictVersions.ours },
      phenomena: { ...r.phenomena },
      irregular: r.irregular.map((i) => ({ ...ref(i), reason: i.reason })),
      missingKanji: r.missingKanji,
      tieBreaks: r.tieBreaks,
      versionSkew: r.versionSkew.map(ref),
    },
  })}\n`;
}

export interface AlignmentFiles {
  readonly jmdictGz: string;
  readonly kanjidicGz: string;
  readonly joyoTsv: string;
  readonly furiganaGz: string;
}

export interface AlignmentPins {
  readonly jmdict: Provenance;
  readonly kanjidic: Provenance;
  readonly furigana: Provenance;
  readonly jmdictVersions: JmdictVersions;
}

async function* gzText(path: string): AsyncGenerator<string> {
  const stream = createReadStream(path).pipe(createGunzip());
  stream.setEncoding('utf8');
  yield* stream as AsyncIterable<string>;
}

/** Full-file run: JMdict subset + KANJIDIC2/Jōyō + JmdictFurigana → aligned rows and report. */
export async function importAlignmentFiles(
  files: AlignmentFiles,
  pins: AlignmentPins,
): Promise<AlignmentImportResult> {
  const [jmdict, kanjidic, furigana] = await Promise.all([
    importJmdictFile(files.jmdictGz, pins.jmdict),
    importKanjidic({
      kanjidic: gzText(files.kanjidicGz),
      joyo: await readFile(files.joyoTsv, 'utf8'),
      provenance: pins.kanjidic,
    }),
    readFile(files.furiganaGz).then((b) => gunzipSync(b).toString('utf8')),
  ]);
  return importAlignment({
    words: jmdict.words,
    furigana,
    kanji: kanjidic.kanji,
    readings: kanjidic.readings,
    provenance: pins.furigana,
    jmdictVersions: pins.jmdictVersions,
  });
}
