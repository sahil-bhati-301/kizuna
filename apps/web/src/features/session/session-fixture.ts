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
