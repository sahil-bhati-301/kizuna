import {
  kanjiById,
  readingsOfKanji,
  wordsOfKanji,
  wordsOfReading,
  type ReleaseIndex,
  type WordRow,
} from '@kizuna/content';
import type { FacetFamily } from './params.js';
import type { Stage } from './stage.js';

/** What mastery needs to know about one of the learner's traces. */
export interface MasteryTrace {
  readonly itemType: 'kanji' | 'word';
  /** The kanji itself, or the word's `ent_seq` as text. */
  readonly itemId: string;
  readonly facet: FacetFamily;
  readonly stage: Stage;
}

export interface MasteryOptions {
  /** Which words lessons draw from. Default: common words, until the curriculum exists (W10). */
  readonly isCurriculumWord?: (word: WordRow) => boolean;
  /**
   * Which flagged facets count. Default: `LAUNCH_FACETS`, so none. `meaning` and `context` always
   * count, named here or not.
   */
  readonly enabledFacets?: ReadonlySet<FacetFamily>;
}

/** One core primary reading, measured through words. */
export interface ReadingSegment {
  readonly readingId: string;
  /** The best stage among the learner's context words that use the reading. */
  readonly stage: Stage;
  /** At least one curriculum word uses it, so Mastered needs it. */
  readonly required: boolean;
}

export interface KanjiMastery {
  readonly literal: string;
  readonly meaning: Stage;
  /** On first, then kun. */
  readonly readings: readonly ReadingSegment[];
  /** Enabled flagged facets that apply to this kanji. */
  readonly isolated: readonly { readonly facet: FacetFamily; readonly stage: Stage }[];
  readonly mastered: boolean;
  readonly mature: boolean;
}

/** The facets that are on in v1 (spec memory.md §4.1). */
export const LAUNCH_FACETS: ReadonlySet<FacetFamily> = new Set<FacetFamily>([
  'meaning',
  'context',
  'word_meaning',
]);

const STAGES: readonly Stage[] = ['new', 'learning', 'young', 'mature', 'strong', 'mastered'];
const atLeast = (stage: Stage, floor: Stage) => STAGES.indexOf(stage) >= STAGES.indexOf(floor);
const best = (stages: readonly Stage[]) =>
  stages.reduce<Stage>((a, b) => (atLeast(a, b) ? a : b), 'new');

/** A kanji's mastery vector, with the Mastered and Mature rules (spec memory.md §4.6). Pure. */
export function kanjiMastery(
  literal: string,
  traces: readonly MasteryTrace[],
  content: ReleaseIndex,
  options: MasteryOptions = {},
): KanjiMastery {
  const { isCurriculumWord = (w) => w.isCommon, enabledFacets = LAUNCH_FACETS } = options;

  const ownStage = (facet: FacetFamily) =>
    best(
      traces
        .filter((t) => t.itemType === 'kanji' && t.itemId === literal && t.facet === facet)
        .map((t) => t.stage),
    );
  const contextTraces = traces.filter((t) => t.itemType === 'word' && t.facet === 'context');
  /** The stages of the learner's context traces of these words. */
  const contextStages = (words: readonly WordRow[]) => {
    const ids = new Set(words.map((w) => String(w.entSeq)));
    return contextTraces.filter((t) => ids.has(t.itemId)).map((t) => t.stage);
  };

  const corePrimary = (kind: 'on' | 'kun') =>
    readingsOfKanji(content, literal).filter(
      (r) => r.isCore && r.isPrimaryOfKind && r.kind === kind,
    );
  const [on, kun] = [corePrimary('on'), corePrimary('kun')];
  const readings = [...on, ...kun].map(({ id }): ReadingSegment => {
    const words = wordsOfReading(content, id);
    return {
      readingId: id,
      stage: best(contextStages(words)),
      required: words.some(isCurriculumWord),
    };
  });

  const flagged: readonly (readonly [FacetFamily, boolean])[] = [
    ['reading_on', on.length > 0],
    ['reading_kun', kun.length > 0],
    ['recognition', kanjiById(content, literal) !== undefined],
  ];
  const isolated = flagged
    .filter(([facet, applies]) => applies && enabledFacets.has(facet))
    .map(([facet]) => ({ facet, stage: ownStage(facet) }));

  const meaning = ownStage('meaning');
  const words = contextStages(wordsOfKanji(content, literal));
  return {
    literal,
    meaning,
    readings,
    isolated,
    mastered:
      atLeast(meaning, 'strong') &&
      readings.every((r) => !r.required || atLeast(r.stage, 'mature')) &&
      isolated.every((s) => atLeast(s.stage, 'strong')),
    mature:
      atLeast(meaning, 'mature') &&
      (words.length === 0 || words.some((stage) => atLeast(stage, 'young'))),
  };
}
