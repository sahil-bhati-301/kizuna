import { kanjiById, wordById, type ReleaseIndex, type WordRow } from '@kizuna/content';
import { EXERCISE_SPEC_VERSION, type ExerciseSpec } from '@kizuna/contracts';
import type { Rng } from '@kizuna/kernel';
import {
  commonWords,
  englishGlosses,
  kanjiItem,
  oncePerIndex,
  sameSpelling,
  schoolKanji,
  wordItem,
} from './content.js';
import type { Catalogue, MeaningItem } from './content.js';
import { meaningKey, nearMeaningsOf, readingKey, type MeaningKey } from './keys.js';
import { buildOptions } from './options.js';

/** `itemId` is a content ID: the kanji for E1, `ent_seq` as text for E4 and E5. */
export type ExerciseRequest =
  | {
      readonly type: 'E1' | 'E5';
      readonly input: 'choice' | 'typed';
      readonly itemId: string;
    }
  | { readonly type: 'E4'; readonly input: 'typed'; readonly itemId: string };

/** The release does not hold what the exercise needs: an unknown item, or one without meanings. */
export class ExerciseUnavailableError extends Error {
  override readonly name = 'ExerciseUnavailableError';
}

const version = EXERCISE_SPEC_VERSION;
/** Looking for near meanings takes most of the time of a plan, so each key is made once. */
const meaningKeysOf = (catalogueOf: (ix: ReleaseIndex) => Catalogue) => {
  const nearOf = nearMeaningsOf(catalogueOf);
  return oncePerIndex((ix) => {
    const made = new Map<string, MeaningKey>();
    return (item: MeaningItem): MeaningKey => {
      const key = made.get(item.id) ?? meaningKey(item, nearOf(ix));
      made.set(item.id, key);
      return key;
    };
  });
};
const kanjiKeys = meaningKeysOf(schoolKanji);
const wordKeys = meaningKeysOf(commonWords);

const wordOf = (ix: ReleaseIndex, itemId: string): WordRow | undefined =>
  /^\d+$/.test(itemId) ? wordById(ix, Number(itemId)) : undefined;

const askable = oncePerIndex(() => new Map<string, boolean>());

/**
 * Whether the release has the item, with a meaning if that is asked for. Cheap, unlike generating
 * the exercise; only a choice can still fail, when a release has too few other items.
 */
export function canAsk(ix: ReleaseIndex, type: ExerciseRequest['type'], itemId: string): boolean {
  const known = askable(ix);
  const key = `${type} ${itemId}`;
  let can = known.get(key);
  if (can === undefined) {
    const kanji = type === 'E1' ? kanjiById(ix, itemId) : undefined;
    const word = type === 'E1' ? undefined : wordOf(ix, itemId);
    const item = kanji ? kanjiItem(ix, kanji) : word && wordItem(ix, word);
    can = item !== undefined && (type === 'E4' || item.meanings.length > 0);
    known.set(key, can);
  }
  return can;
}

function findWord(ix: ReleaseIndex, itemId: string): WordRow {
  const word = wordOf(ix, itemId);
  if (!word) throw new ExerciseUnavailableError(`no word ${itemId} in release ${ix.semver}`);
  return word;
}

function findKanji(ix: ReleaseIndex, itemId: string) {
  const kanji = kanjiById(ix, itemId);
  if (!kanji) throw new ExerciseUnavailableError(`no kanji ${itemId} in release ${ix.semver}`);
  return kanji;
}

/** E4: a word's reading. With other readings for the same spelling, a gloss says which is meant. */
function wordReading(ix: ReleaseIndex, word: WordRow): ExerciseSpec {
  const key = readingKey(ix, word);
  const gloss = key.altValid.length > 0 ? englishGlosses(word)[0] : undefined;
  return {
    version,
    type: 'E4',
    input: 'typed',
    prompt: { text: word.headword, ...(gloss !== undefined && { gloss }) },
    key,
  };
}

function meaning(
  { type, input }: { readonly type: 'E1' | 'E5'; readonly input: 'choice' | 'typed' },
  prompt: { readonly text: string; readonly reading?: string },
  item: MeaningItem,
  catalogue: Catalogue,
  keyOf: (item: MeaningItem) => MeaningKey,
  rng: Rng,
): ExerciseSpec {
  if (item.meanings.length === 0) throw new ExerciseUnavailableError(`${item.id} has no meaning`);
  if (input === 'typed') return { version, type, input, prompt, key: keyOf(item) };
  const options = buildOptions(item, catalogue, rng);
  if (!options) throw new ExerciseUnavailableError(`too few wrong choices for ${item.id}`);
  return {
    version,
    type,
    input,
    prompt,
    options,
    key: { kind: 'choice', correctOptionId: item.id },
  };
}

/**
 * Builds one exercise with its answer key. Pure: the same release, request and RNG state give the
 * same spec, whatever order the database returned the rows in. Only choices use the RNG.
 */
export function generateExercise(
  ix: ReleaseIndex,
  request: ExerciseRequest,
  rng: Rng,
): ExerciseSpec {
  switch (request.type) {
    case 'E1': {
      const kanji = findKanji(ix, request.itemId);
      const item = kanjiItem(ix, kanji);
      return meaning(request, { text: kanji.literal }, item, schoolKanji(ix), kanjiKeys(ix), rng);
    }
    case 'E4':
      return wordReading(ix, findWord(ix, request.itemId));
    case 'E5': {
      const word = findWord(ix, request.itemId);
      const item = wordItem(ix, word);
      // The reading tells 生物 (せいぶつ) from 生物 (なまもの). Also when the other word is not
      // common, as なまもの is not: a few words more than "another common word".
      const prompt = {
        text: word.headword,
        ...(sameSpelling(ix, word).length > 0 && { reading: word.kana }),
      };
      return meaning(request, prompt, item, commonWords(ix), wordKeys(ix), rng);
    }
  }
}
