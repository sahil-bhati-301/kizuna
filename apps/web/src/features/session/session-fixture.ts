import type { StudySession } from '../../shared/api';

type Item = StudySession['items'][number];
type Spec = Item['exercises'][number]['spec'];

const MEANINGS: Record<string, string> = {
  日: 'sun',
  一: 'one',
  人: 'person',
  年: 'year',
  大: 'big',
  十: 'ten',
  海: 'sea',
};

export const choiceSpec = (kanji: string): Spec => ({
  version: 1,
  type: 'E1',
  input: 'choice',
  prompt: { text: kanji },
  options: [
    { id: '本', text: 'book', relation: 'random' },
    { id: kanji, text: MEANINGS[kanji]!, relation: 'correct' },
    { id: '水', text: 'water', relation: 'random' },
    { id: '火', text: 'fire', relation: 'random' },
  ],
  key: { kind: 'choice', correctOptionId: kanji },
});
export const typedSpec = (kanji: string, accept = [MEANINGS[kanji]!]): Spec => ({
  version: 1,
  type: 'E1',
  input: 'typed',
  prompt: { text: kanji },
  key: { kind: 'meaning', accept },
});
export const readingSpec: Spec = {
  version: 1,
  type: 'E4',
  input: 'typed',
  prompt: { text: '明日', gloss: 'tomorrow' },
  key: { kind: 'reading', accept: ['あした'], altValid: ['みょうにち'] },
};

let count = 0;
const exercises = (...specs: Spec[]) => specs.map((spec) => ({ id: `x${++count}`, spec }));

export const newKanji = (kanji: string): Item => ({
  itemType: 'kanji',
  itemId: kanji,
  facet: 'meaning',
  reason: 'NEW',
  lessonCard: {
    kanji,
    keyword: MEANINGS[kanji]!,
    meanings: ['day'],
    readings: [{ kind: 'kun', kana: 'ひ', okurigana: null }],
    words: [{ text: '日本', reading: 'にほん', gloss: 'Japan' }],
  },
  exercises: exercises(choiceSpec(kanji), typedSpec(kanji)),
});
/** Both items of the new word 生物; the card is on the one named, as the server puts it. */
export const newWord = (cardOn: 'context' | 'word_meaning' = 'context'): [Item, Item] => {
  const item = (facet: 'context' | 'word_meaning', ...specs: Spec[]): Item => ({
    itemType: 'word',
    itemId: '1379430',
    facet,
    reason: 'CONTEXT_UNLOCK',
    lessonCard: null,
    ...(facet === cardOn && {
      wordCard: {
        text: '生物',
        reading: 'せいぶつ',
        meanings: ['living thing', 'organism'],
        kanji: [
          { kanji: '生', keyword: 'life' },
          { kanji: '物', keyword: 'thing' },
        ],
      },
    }),
    exercises: exercises(...specs),
  });
  const prompt = { text: '生物', reading: 'せいぶつ' };
  return [
    item('context', {
      version: 1,
      type: 'E4',
      input: 'typed',
      prompt: { text: '生物', gloss: 'living thing' },
      key: { kind: 'reading', accept: ['せいぶつ'] },
    }),
    item(
      'word_meaning',
      {
        version: 1,
        type: 'E5',
        input: 'choice',
        prompt,
        options: [
          { id: '1', text: 'book', relation: 'random' },
          { id: '1379430', text: 'living thing', relation: 'correct' },
        ],
        key: { kind: 'choice', correctOptionId: '1379430' },
      },
      {
        version: 1,
        type: 'E5',
        input: 'typed',
        prompt,
        key: { kind: 'meaning', accept: ['living thing'] },
      },
    ),
  ];
};
/** Missed on three days in a row: the same card and questions as when it was new (W10-5). */
export const againKanji = (kanji: string): Item => ({ ...newKanji(kanji), reason: 'RETEACH' });
/**
 * Both items of 生物 as `newWord` makes them, with those named taught again. The other one is due and
 * only typed.
 */
export const againWord = (
  cardOn: 'context' | 'word_meaning',
  again: readonly Item['facet'][] = ['context', 'word_meaning'],
): Item[] =>
  newWord(cardOn).map((item) =>
    again.includes(item.facet)
      ? { ...item, reason: 'RETEACH' }
      : {
          ...item,
          reason: 'DUE',
          exercises: item.exercises.filter((e) => e.spec.input === 'typed'),
        },
  );
export const dueItem = (spec: Spec): Item => ({
  itemType: spec.type === 'E1' ? 'kanji' : 'word',
  itemId: spec.type === 'E1' ? spec.prompt.text : '1234',
  facet: spec.type === 'E4' ? 'context' : 'meaning',
  reason: 'DUE',
  lessonCard: null,
  exercises: exercises(spec),
});

/** Exercise IDs count up from `x1` in the order the items are made. */
export function sessionWith(make: () => Item[], over: Partial<StudySession> = {}): StudySession {
  count = 0;
  return {
    id: '0193e000-0000-7000-8000-0000000000f1',
    mode: 'daily',
    status: 'active',
    startedAt: '2026-12-31T08:00:00.000Z',
    completedAt: null,
    items: make(),
    progress: {},
    ...over,
  };
}
