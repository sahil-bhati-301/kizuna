import { kanjiById, wordById, type ReleaseIndex } from '@kizuna/content';
import type { WordCard } from '@kizuna/contracts';
import { kanjiItem, wordItem } from './content.js';
import { ExerciseUnavailableError } from './generate.js';

const MAX_MEANINGS = 3;

/** What a learner sees before the first exercise of a new word. Pure. */
export function buildWordCard(ix: ReleaseIndex, itemId: string): WordCard {
  const word = /^\d+$/.test(itemId) ? wordById(ix, Number(itemId)) : undefined;
  if (!word)
    throw new ExerciseUnavailableError(`no word card for ${itemId} in release ${ix.semver}`);

  const written = [...(ix.wordKanjiByWord.get(word.entSeq) ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((k) => k.kanjiLiteral);
  const kanji = [...new Set(written)].flatMap((literal) => {
    const row = kanjiById(ix, literal);
    // The keyword is the first meaning (`kanjiItem`).
    const keyword = row && kanjiItem(ix, row).meanings[0]?.text;
    return keyword === undefined ? [] : [{ kanji: literal, keyword }];
  });

  return {
    text: word.headword,
    reading: word.kana,
    meanings: wordItem(ix, word)
      .meanings.slice(0, MAX_MEANINGS)
      .map((m) => m.text),
    kanji,
  };
}
