import { kanjiById, readingsOfKanji, wordsOfKanji, type ReleaseIndex } from '@kizuna/content';
import type { LessonCard } from '@kizuna/contracts';
import { byText, englishGlosses, kanjiItem } from './content.js';
import { ExerciseUnavailableError } from './generate.js';

const MAX_MEANINGS = 3;
const MAX_WORDS = 3;

/** What a learner sees before the first exercise of a new kanji. Pure. */
export function buildLessonCard(ix: ReleaseIndex, literal: string): LessonCard {
  const kanji = kanjiById(ix, literal);
  // The keyword is the first meaning (`kanjiItem`).
  const [keyword, ...meanings] = kanji ? kanjiItem(ix, kanji).meanings.map((m) => m.text) : [];
  if (keyword === undefined)
    throw new ExerciseUnavailableError(`no lesson card for ${literal} in release ${ix.semver}`);

  const core = readingsOfKanji(ix, literal)
    .filter((r) => r.isCore)
    .sort(
      (a, b) =>
        Number(b.isPrimaryOfKind) - Number(a.isPrimaryOfKind) ||
        b.usageWeight - a.usageWeight ||
        byText(a.id, b.id),
    );
  const readings = (['on', 'kun'] as const).flatMap((kind) =>
    core.filter((r) => r.kind === kind).map(({ kana, okurigana }) => ({ kind, kana, okurigana })),
  );

  // 市場 is two entries (いちば and しじょう): the card shows a spelling once.
  const shown = new Set<string>();
  const words = wordsOfKanji(ix, literal)
    .filter((w) => w.isCommon)
    .sort((a, b) => (a.freqRank ?? Infinity) - (b.freqRank ?? Infinity) || a.entSeq - b.entSeq)
    .flatMap((w) => {
      const gloss = englishGlosses(w)[0];
      if (gloss === undefined || shown.has(w.headword)) return [];
      shown.add(w.headword);
      return [{ text: w.headword, reading: w.kana, gloss }];
    })
    .slice(0, MAX_WORDS);

  return { kanji: literal, keyword, meanings: meanings.slice(0, MAX_MEANINGS), readings, words };
}
