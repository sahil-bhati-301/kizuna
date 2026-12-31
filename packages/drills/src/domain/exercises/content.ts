import { keywordOf, type KanjiRow, type ReleaseIndex, type WordRow } from '@kizuna/content';
import { normaliseMeaning } from '../../grading/meaning.js';

// The parts of the content release that exercises need. The database returns rows in no fixed
// order, so everything here that reaches a spec is put in an order of its own.

/** The last school grade in KANJIDIC2 (8 is secondary school; 9 and 10 are name kanji). */
const LAST_SCHOOL_GRADE = 8;
const NOT_IN_SCHOOL = LAST_SCHOOL_GRADE + 1;

/** Spelling marks of forms that are irregular or only there for searching. */
const IRREGULAR_FORMS: ReadonlySet<string> = new Set(['iK', 'io', 'sK']);

interface LangText {
  readonly lang: string;
  readonly text: string;
}
interface AltForm {
  readonly kind: 'kanji' | 'kana';
  readonly text: string;
  readonly info: readonly string[];
}

/** An English meaning as written in the source, and as the grader compares it. */
export interface Meaning {
  readonly text: string;
  readonly normalised: string;
}

/** A kanji or word whose meaning can be asked for or offered as a choice. */
export interface MeaningItem {
  /** The content ID: the kanji, or `ent_seq` as text. */
  readonly id: string;
  /** Every accepted meaning, distinct once normalised. The first one is shown as the choice. */
  readonly meanings: readonly Meaning[];
  readonly grade: number;
  /** The ways to write it. Items that share one are never offered together. */
  readonly forms: readonly string[];
}

/** Computes something from an index once and keeps it as long as the index lives. */
export function oncePerIndex<T>(build: (ix: ReleaseIndex) => T): (ix: ReleaseIndex) => T {
  const cache = new WeakMap<ReleaseIndex, { readonly value: T }>();
  return (ix) => {
    const known = cache.get(ix);
    if (known) return known.value;
    const value = build(ix);
    cache.set(ix, { value });
    return value;
  };
}

/** Order by UTF-16 code unit: the same on every machine, unlike `localeCompare`. */
export const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** KANJIDIC2 lists notes among the meanings: "one radical (no.1)" and "(kokuji)". */
const isIndexEntry = (text: string): boolean =>
  /\bradical \(no\. ?\d+\)$/.test(text) || text === '(kokuji)';

/** Without entries that normalise to nothing or to the same text as an earlier one. */
function distinctMeanings(texts: readonly string[]): Meaning[] {
  const seen = new Set(['']);
  const meanings: Meaning[] = [];
  for (const text of texts) {
    const normalised = normaliseMeaning(text);
    if (seen.has(normalised)) continue;
    seen.add(normalised);
    meanings.push({ text, normalised });
  }
  return meanings;
}

const schoolGrade = (kanji: KanjiRow | undefined): number =>
  Math.min(kanji?.grade ?? NOT_IN_SCHOOL, NOT_IN_SCHOOL);

/** The keyword first, then the English KANJIDIC2 meanings. */
export function kanjiItem(ix: ReleaseIndex, kanji: KanjiRow): MeaningItem {
  const keyword = keywordOf(ix, 'kanji', kanji.literal);
  const english = (kanji.meanings as readonly LangText[])
    .filter((m) => m.lang === 'en' && !isIndexEntry(m.text))
    .map((m) => m.text);
  return {
    id: kanji.literal,
    meanings: distinctMeanings(keyword === undefined ? english : [keyword, ...english]),
    grade: schoolGrade(kanji),
    forms: [kanji.literal],
  };
}

export const englishGlosses = (word: WordRow): string[] =>
  (word.senses as readonly { readonly glosses: readonly LangText[] }[]).flatMap((sense) =>
    sense.glosses.filter((g) => g.lang === 'eng').map((g) => g.text),
  );

const altForms = (word: WordRow): readonly AltForm[] => word.altForms as readonly AltForm[];

/** Kana marks of forms that are irregular or only there for searching: not `ok`, `rk`, `gikun`. */
const UNACCEPTED_KANA: ReadonlySet<string> = new Set(['ik', 'sk']);

/** The kana forms that count as a reading, the main one (always) first. */
export const kanaForms = (word: WordRow): string[] => [
  word.kana,
  ...altForms(word)
    .filter((f) => f.kind === 'kana' && !f.info.some((i) => UNACCEPTED_KANA.has(i)))
    .map((f) => f.text),
];

const writtenForms = (word: WordRow): string[] => [
  word.headword,
  ...altForms(word)
    .filter((f) => f.kind === 'kanji' && !f.info.some((i) => IRREGULAR_FORMS.has(i)))
    .map((f) => f.text),
];

/** A word belongs to the grade in which the last of its kanji is taught. */
export function wordItem(ix: ReleaseIndex, word: WordRow): MeaningItem {
  const kanji = ix.wordKanjiByWord.get(word.entSeq) ?? [];
  return {
    id: String(word.entSeq),
    meanings: distinctMeanings(englishGlosses(word)),
    grade: Math.max(0, ...kanji.map((k) => schoolGrade(ix.kanjiByLiteral.get(k.kanjiLiteral)))),
    forms: writtenForms(word),
  };
}

/** The kanji a word is written with, in a fixed order. */
export const kanjiOfWord = (ix: ReleaseIndex, itemId: string): string[] =>
  (ix.wordKanjiByWord.get(Number(itemId)) ?? []).map((k) => k.kanjiLiteral).sort(byText);

/** The items that supply wrong choices and meanings to reject: all in one fixed order. */
export interface Catalogue {
  readonly all: readonly MeaningItem[];
  readonly byGrade: ReadonlyMap<number, readonly MeaningItem[]>;
}

function catalogue(items: readonly MeaningItem[]): Catalogue {
  const all = items.filter((i) => i.meanings.length > 0).sort((a, b) => byText(a.id, b.id));
  const byGrade = new Map<number, MeaningItem[]>();
  for (const item of all) {
    const group = byGrade.get(item.grade);
    if (group) group.push(item);
    else byGrade.set(item.grade, [item]);
  }
  return { all, byGrade };
}

export const schoolKanji = oncePerIndex((ix) =>
  catalogue([...ix.kanjiByLiteral.values()].filter((k) => k.isJoyo).map((k) => kanjiItem(ix, k))),
);

export const commonWords = oncePerIndex((ix) =>
  catalogue([...ix.wordById.values()].filter((w) => w.isCommon).map((w) => wordItem(ix, w))),
);

const wordsByForm = oncePerIndex((ix) => {
  const byForm = new Map<string, WordRow[]>();
  for (const word of [...ix.wordById.values()].sort((a, b) => a.entSeq - b.entSeq)) {
    for (const form of new Set(writtenForms(word))) {
      const group = byForm.get(form);
      if (group) group.push(word);
      else byForm.set(form, [word]);
    }
  }
  return byForm;
});

/** Other dictionary entries written like this word's headword: 生物 is せいぶつ and なまもの. */
export const sameSpelling = (ix: ReleaseIndex, word: WordRow): WordRow[] =>
  (wordsByForm(ix).get(word.headword) ?? []).filter((w) => w.entSeq !== word.entSeq);

/** New kanji by school grade, then how common they are in newspapers (W08-3 Q3a), until W10. */
export const newKanjiOrder = oncePerIndex((ix) =>
  [...ix.kanjiByLiteral.values()]
    .filter((k) => k.isJoyo)
    .sort(
      (a, b) =>
        schoolGrade(a) - schoolGrade(b) ||
        (a.freqRank ?? Infinity) - (b.freqRank ?? Infinity) ||
        byText(a.literal, b.literal),
    )
    .map((k) => k.literal),
);
