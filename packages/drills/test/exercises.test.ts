// W08-2 AC 1-4 and 6: the generators over real content (every school kanji, common words).
import {
  exerciseSpecSchema,
  lessonCardSchema,
  wordCardSchema,
  type ExerciseAnswerKey,
  type ExerciseSpec,
} from '@kizuna/contracts';
import type { ReleaseIndex, ReleaseRows } from '@kizuna/content';
import { createSeededRng } from '@kizuna/kernel';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  buildLessonCard,
  buildWordCard,
  ExerciseUnavailableError,
  generateExercise,
  grade,
  type AnswerKey,
  type ExerciseRequest,
} from '../src/index.js';
import { canonicalJson } from '../src/domain/exercises/canonical-json.js';
import { normaliseMeaning } from '../src/grading/meaning.js';
import { fixtureRows, indexOf } from './fixture.js';

const rows = fixtureRows();
const ix = indexOf(rows);
const kanji = rows.kanji.map((k) => k.literal);
const commonWords = rows.word.filter((w) => w.isCommon).map((w) => String(w.entSeq));

const make = (request: ExerciseRequest, seed = 1, index: ReleaseIndex = ix): ExerciseSpec =>
  generateExercise(index, request, createSeededRng(seed));
type Spec<T extends string, I extends string> = Extract<ExerciseSpec, { type: T; input: I }>;
const choice = (type: 'E1' | 'E5', itemId: string, seed = 1, index = ix) =>
  make({ type, input: 'choice', itemId }, seed, index) as Spec<'E1' | 'E5', 'choice'>;
const typed = (type: 'E1' | 'E5', itemId: string, index = ix) =>
  make({ type, input: 'typed', itemId }, 1, index) as Spec<'E1' | 'E5', 'typed'>;
const reading = (itemId: string, index = ix) =>
  make({ type: 'E4', input: 'typed', itemId }, 1, index) as Spec<'E4', 'typed'>;
const answer = (spec: ExerciseSpec, text: string) => grade(spec.key, { kind: 'text', text });

/** 海外, 今日, 生物 (せいぶつ), 市場 (いちば) and 辛い (からい). */
const GOLDEN_WORDS = ['1201260', '1579110', '1379430', '1308300', '1365850'];
const GOLDEN_KANJI = ['一', '日', '海', '生', '職'];

/** The rows with a word or a kanji changed or added. */
const withRows = (over: Partial<ReleaseRows>): ReleaseIndex =>
  indexOf({ ...fixtureRows(), ...over });

describe('AC1: the spec', () => {
  it('uses exactly the answer key that the grader takes', () => {
    expectTypeOf<ExerciseAnswerKey>().toEqualTypeOf<AnswerKey>();
  });

  it('fits the schema, for every type and input', () => {
    for (const itemId of GOLDEN_KANJI)
      for (const spec of [choice('E1', itemId), typed('E1', itemId)])
        expect(exerciseSpecSchema.parse(spec)).toEqual(spec);
    for (const itemId of GOLDEN_WORDS)
      for (const spec of [choice('E5', itemId), typed('E5', itemId), reading(itemId)])
        expect(exerciseSpecSchema.parse(spec)).toEqual(spec);
  });

  it('refuses any other field, and E4 as a choice', () => {
    const spec = reading('1201260');
    expect(exerciseSpecSchema.safeParse({ ...spec, userId: 'x' }).success).toBe(false);
    expect(exerciseSpecSchema.safeParse({ ...choice('E5', '1201260'), type: 'E4' }).success).toBe(
      false,
    );
  });
});

describe('AC2: generators', () => {
  it('match the golden files', async () => {
    const golden = {
      kanji: GOLDEN_KANJI.map((k, i) => [choice('E1', k, i), typed('E1', k)]),
      words: GOLDEN_WORDS.map((w, i) => [choice('E5', w, i), typed('E5', w), reading(w)]),
      cards: GOLDEN_KANJI.map((k) => buildLessonCard(ix, k)),
      wordCards: GOLDEN_WORDS.map((w) => buildWordCard(ix, w)),
    };
    await expect(JSON.stringify(golden, null, 2)).toMatchFileSnapshot('__golden__/exercises.json');
  });

  it('do not depend on the order of the database rows', () => {
    const reversed = Object.fromEntries(
      Object.entries(fixtureRows()).map(([table, list]) => [table, [...list].reverse()]),
    ) as unknown as ReleaseRows;
    const other = indexOf(reversed);
    for (const k of GOLDEN_KANJI) {
      expect(choice('E1', k, 7, other)).toEqual(choice('E1', k, 7));
      expect(typed('E1', k, other)).toEqual(typed('E1', k));
      expect(buildLessonCard(other, k)).toEqual(buildLessonCard(ix, k));
    }
    for (const w of GOLDEN_WORDS) {
      expect(choice('E5', w, 7, other)).toEqual(choice('E5', w, 7));
      expect(typed('E5', w, other)).toEqual(typed('E5', w));
      expect(reading(w, other)).toEqual(reading(w));
      expect(buildWordCard(other, w)).toEqual(buildWordCard(ix, w));
    }
  });

  it('name an item the release does not have, or that has no meaning', () => {
    const bare = { ...rows.word[0]!, entSeq: 1, senses: [] };
    const index = withRows({ word: [...rows.word, bare] });
    expect(() => choice('E1', 'x')).toThrow(ExerciseUnavailableError);
    expect(() => reading('12abc')).toThrow(ExerciseUnavailableError);
    expect(() => typed('E5', '1', index)).toThrow(ExerciseUnavailableError);
    expect(() => buildLessonCard(ix, 'x')).toThrow(ExerciseUnavailableError);
  });
});

describe('AC3: answer keys', () => {
  it('kanji: keyword first, English meanings, no index entries', () => {
    expect(typed('E1', '一').key.accept).toEqual(['one']);
    expect(typed('E1', '日').key.accept).toEqual(['sun', 'day', 'Japan', 'counter for days']);
    const all = kanji.flatMap((k) => typed('E1', k).key.accept);
    expect(all.filter((text) => /radical \(no|kokuji/.test(text))).toEqual([]);
  });

  it('words: every English gloss of the entry', () => {
    expect(typed('E5', '1379430').key.accept).toEqual([
      'living thing',
      'organism',
      'creature',
      'life',
      'biology',
    ]);
  });

  /** The near meanings of others, found by comparing with every meaning in the fixture. */
  const expectAllRejects = (specs: readonly Spec<'E1' | 'E5', 'typed'>[], every: number) => {
    const others = new Set(specs.flatMap((s) => s.key.accept.map(normaliseMeaning)));
    let found = 0;
    for (const spec of specs.filter((_, i) => i % every === 0)) {
      const { key } = spec;
      const accept = new Set(key.accept.map(normaliseMeaning));
      // Forgiven without `rejects` as a typing mistake or a plural; another spelling is no mix-up.
      const isRight = (text: string, rejects: string[]) =>
        grade({ ...key, rejects }, { kind: 'text', text }).result === 'correct';
      const near = new Set(
        [...others].filter((o) => !accept.has(o) && isRight(o, []) && !isRight(o, [o])),
      );
      for (const o of near) expect(answer(spec, o).result, o).toBe('wrong');
      for (const o of key.rejects ?? []) expect(near, o).toContain(normaliseMeaning(o));
      found += near.size;
    }
    expect(found).toBeGreaterThan(5);
  };

  it('rejects hold every near meaning of another school kanji, and nothing else', () => {
    expectAllRejects(
      kanji.map((k) => typed('E1', k)),
      80,
    );
  }, 20_000);

  it('rejects hold every near meaning of another common word, and nothing else', () => {
    expectAllRejects(
      commonWords.map((w) => typed('E5', w)),
      400,
    );
  }, 20_000);

  it('every accepted text is right and every rejected one wrong', () => {
    const specs = [
      ...kanji.map((k) => typed('E1', k)),
      ...commonWords.filter((_, i) => i % 5 === 0).map((w) => typed('E5', w)),
    ];
    for (const spec of specs) {
      for (const text of spec.key.accept) expect(answer(spec, text).result, text).toBe('correct');
      for (const text of spec.key.rejects ?? [])
        expect(answer(spec, text).result, text).toBe('wrong');
    }
  });

  it('readings: every kana form is right; another entry with that spelling is a real reading', () => {
    expect(reading('1201260')).toMatchObject({
      prompt: { text: '海外' },
      key: { accept: ['かいがい'], altValid: [] },
    });
    expect(reading('1201260').prompt).not.toHaveProperty('gloss');
    expect(reading('1579110').key.accept).toEqual(['きょう', 'こんにち', 'こんち', 'こんじつ']);

    const creature = reading('1379430');
    expect(creature.prompt).toEqual({ text: '生物', gloss: 'living thing' });
    expect(answer(creature, 'seibutsu').result).toBe('correct');
    expect(answer(creature, 'なまもの').result).toBe('alt_valid');
  });

  it('every accepted reading of every common word is right', () => {
    for (const w of commonWords) {
      const spec = reading(w);
      for (const text of spec.key.accept) expect(answer(spec, text).result, text).toBe('correct');
      for (const text of spec.key.altValid ?? [])
        expect(answer(spec, text).result, text).toBe('alt_valid');
      expect('gloss' in spec.prompt).toBe((spec.key.altValid ?? []).length > 0);
    }
  });

  it('an irregular spelling of another entry does not count as the same spelling', () => {
    const other = (info: string[]) => ({
      ...rows.word[0]!,
      entSeq: 1,
      headword: '別',
      kana: 'べつ',
      altForms: [{ kind: 'kanji', text: '海外', info }],
    });
    const index = (info: string[]) => withRows({ word: [...rows.word, other(info)] });
    expect(reading('1201260', index([])).key.altValid).toContain('べつ');
    expect(reading('1201260', index(['sK'])).key.altValid).toEqual([]);
  });
});

describe('W10-7: kana forms that count as a reading', () => {
  const souvenir = {
    ...rows.word[0]!,
    entSeq: 1002500,
    headword: 'お土産',
    kana: 'おみやげ',
    altForms: [
      { kind: 'kanji', text: '御土産', info: ['sK'] },
      { kind: 'kana', text: 'おみあげ', info: ['sk'] },
    ],
  };

  it('a search-only form is wrong, the main one right', () => {
    const spec = reading('1002500', withRows({ word: [...rows.word, souvenir] }));
    expect(spec.key.accept).toEqual(['おみやげ']);
    expect(answer(spec, 'おみあげ').result).toBe('wrong');
    expect(answer(spec, 'おみやげ').result).toBe('correct');
  });

  it('an irregular form is wrong', () => {
    const word = rows.word.find((w) => w.headword === '決して')!;
    const spec = reading(String(word.entSeq));
    expect(spec.key.accept).toContain('けっして');
    expect(answer(spec, 'けして').result).toBe('wrong');
  });

  it('an old form still counts, and the main form always does', () => {
    const word = {
      ...souvenir,
      altForms: [
        { kind: 'kana', text: 'つと', info: ['ok'] },
        { kind: 'kana', text: 'みや', info: ['rk', 'gikun'] },
      ],
    };
    expect(reading('1002500', withRows({ word: [...rows.word, word] })).key.accept).toEqual([
      'おみやげ',
      'つと',
      'みや',
    ]);
  });

  it("another entry's unaccepted forms are not a real reading either", () => {
    const other = { ...souvenir, entSeq: 1, headword: '海外', kana: 'べつ' };
    const index = withRows({ word: [...rows.word, other] });
    expect(reading('1201260', index).key.altValid).toEqual(['べつ']);
  });
});

describe('W10-7: the reading in the meaning question', () => {
  it('is shown when another word has the same spelling, common or not', () => {
    const living = rows.word.filter((w) => w.headword === '生物');
    expect(living.map((w) => w.kana).sort()).toEqual(['せいぶつ', 'なまもの']);
    for (const w of living)
      for (const spec of [choice('E5', String(w.entSeq)), typed('E5', String(w.entSeq))])
        expect(spec.prompt).toEqual({ text: '生物', reading: w.kana });
  });

  it('is not shown otherwise', () => {
    for (const spec of [choice('E5', '1201260'), typed('E5', '1201260')])
      expect(spec.prompt).toEqual({ text: '海外' });
  });
});

describe('W10-7: word card', () => {
  it('has the word, its reading, meanings and kanji with keywords', () => {
    expect(buildWordCard(ix, '1379430')).toEqual({
      text: '生物',
      reading: 'せいぶつ',
      meanings: ['living thing', 'organism', 'creature'],
      kanji: [
        { kanji: '生', keyword: buildLessonCard(ix, '生').keyword },
        { kanji: '物', keyword: buildLessonCard(ix, '物').keyword },
      ],
    });
  });

  it('lists a repeated kanji once, and leaves out one without a meaning', () => {
    const word = { ...rows.word[0]!, entSeq: 1, headword: '海一海', senses: [] };
    const wordKanji = ['海', '一', '海', '々'].map((kanjiLiteral, position) => ({
      ...rows.wordKanji[0]!,
      wordEntSeq: 1,
      position,
      kanjiLiteral,
    }));
    const card = buildWordCard(
      withRows({ word: [...rows.word, word], wordKanji: [...wordKanji].reverse() }),
      '1',
    );
    expect(card.meanings).toEqual([]);
    expect(card.kanji.map((k) => k.kanji)).toEqual(['海', '一']);
  });

  it('fits the schema for every word, and names a word the release does not have', () => {
    for (const { entSeq } of rows.word) {
      const card = buildWordCard(ix, String(entSeq));
      expect(wordCardSchema.parse(card)).toEqual(card);
    }
    expect(() => buildWordCard(ix, '1')).toThrow(ExerciseUnavailableError);
    expect(() => buildWordCard(ix, '海')).toThrow(ExerciseUnavailableError);
  });
});

describe('AC4: choices', () => {
  const gradeOf = new Map(rows.kanji.map((k) => [k.literal, k.grade]));

  it('every school kanji: four options of its grade, one right, no shared meaning', () => {
    const accepts = new Map(kanji.map((k) => [k, typed('E1', k).key.accept]));
    const meanings = new Map([...accepts].map(([k, texts]) => [k, texts.map(normaliseMeaning)]));
    const places = [0, 0, 0, 0];
    kanji.forEach((literal, seed) => {
      const spec = choice('E1', literal, seed);
      expect(spec.options).toHaveLength(4);
      expect(new Set(spec.options.map((o) => o.id)).size).toBe(4);
      const right = spec.options.filter(
        (o) => grade(spec.key, { kind: 'choice', optionId: o.id }).result === 'correct',
      );
      expect(right).toEqual([{ id: literal, text: accepts.get(literal)![0], relation: 'correct' }]);
      places[spec.options.indexOf(right[0]!)]!++;
      for (const option of spec.options) {
        expect(gradeOf.get(option.id)).toBe(gradeOf.get(literal));
        if (option.id !== literal) expect(option.relation).toBe('random');
      }
      const shown = spec.options.flatMap((o) => meanings.get(o.id)!);
      expect(new Set(shown).size, literal).toBe(shown.length);
    });
    // About 534 each; a fixed or missing place would be far outside.
    for (const count of places) expect(count).toBeGreaterThan(440);
  });

  it('common words: four options, one right, never the same spelling', () => {
    const headword = new Map(rows.word.map((w) => [String(w.entSeq), w.headword]));
    commonWords.forEach((id, seed) => {
      const spec = choice('E5', id, seed);
      expect(spec.options).toHaveLength(4);
      expect(spec.options.filter((o) => o.relation === 'correct').map((o) => o.id)).toEqual([id]);
      expect(new Set(spec.options.map((o) => o.text)).size).toBe(4);
      expect(new Set(spec.options.map((o) => headword.get(o.id))).size).toBe(4);
    });
  });

  it('takes other grades when the grade is too small, and gives up without four items', () => {
    const few = (count: number, grades: number[]) =>
      withRows({
        kanji: ['一', '海', '職', '森', '犬']
          .slice(0, count)
          .map((l, i) => ({ ...rows.kanji.find((k) => k.literal === l)!, grade: grades[i]! })),
      });
    const spec = choice('E1', '一', 3, few(5, [1, 1, 2, 3, 4]));
    expect(spec.options).toHaveLength(4);
    expect(spec.options.map((o) => o.id)).toContain('海');
    expect(() => choice('E1', '一', 3, few(3, [1, 1, 1]))).toThrow(ExerciseUnavailableError);
  });
});

describe('AC6: lesson card', () => {
  it('has the keyword, other meanings, core readings and common words', () => {
    expect(buildLessonCard(ix, '海')).toEqual({
      kanji: '海',
      keyword: 'sea',
      meanings: ['ocean'],
      readings: [
        { kind: 'on', kana: 'かい', okurigana: null },
        { kind: 'kun', kana: 'うみ', okurigana: null },
      ],
      words: expect.any(Array),
    });
    const life = buildLessonCard(ix, '生');
    expect(life.readings.slice(0, 2).map((r) => r.kana)).toEqual(['せい', 'しょう']);
    expect(life.readings.find((r) => r.kind === 'kun')!.kana).toBe('なま');
    expect(life.words).toHaveLength(3);
  });

  it('fits the schema for every school kanji', () => {
    for (const literal of kanji) {
      const card = buildLessonCard(ix, literal);
      expect(lessonCardSchema.parse(card)).toEqual(card);
      expect(card.meanings).not.toContain(card.keyword);
      expect(new Set(card.words.map((w) => w.text)).size, literal).toBe(card.words.length);
      for (const { kana } of card.readings) expect(kana).toMatch(/^[ぁ-ゖー]+$/);
    }
  });
});

describe('canonical JSON', () => {
  it('does not depend on key order, and keeps array order', () => {
    expect(canonicalJson({ b: [2, 1], a: { d: 1, c: '"' } })).toBe(
      '{"a":{"c":"\\"","d":1},"b":[2,1]}',
    );
    expect(canonicalJson({ a: { c: '"', d: 1 }, b: [2, 1] })).toBe(
      canonicalJson({ b: [2, 1], a: { d: 1, c: '"' } }),
    );
  });
});
