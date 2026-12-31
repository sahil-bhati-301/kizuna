// W08-1 AC 2 to 6: invariants of the grader.
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { grade, type AnswerKey, type AnswerResponse } from './index.js';

const text = (value: string): AnswerResponse => ({ kind: 'text', text: value });

/** Any UTF-16 string, lone surrogates included, plus strings that trip careless lookups. */
const anyText = fc.oneof(
  fc.array(fc.integer({ min: 0, max: 0xffff })).map((units) => String.fromCharCode(...units)),
  fc.string({ unit: 'binary' }),
  fc.string(),
  fc.constantFrom(
    '__proto__',
    'constructor',
    'toString',
    'hasOwnProperty',
    '\ud800',
    '\udc00',
    '(',
  ),
);
const anyKey: fc.Arbitrary<AnswerKey> = fc.oneof(
  fc.record({
    kind: fc.constant('meaning' as const),
    accept: fc.array(anyText, { maxLength: 5 }),
    rejects: fc.array(anyText, { maxLength: 5 }),
  }),
  fc.record({
    kind: fc.constant('reading' as const),
    accept: fc.array(anyText, { maxLength: 5 }),
    alternatives: fc.array(anyText, { maxLength: 5 }),
  }),
  fc.record({ kind: fc.constant('choice' as const), correctOptionId: anyText }),
);
const anyResponse: fc.Arbitrary<AnswerResponse> = fc.oneof(
  anyText.map(text),
  anyText.map((optionId) => ({ kind: 'choice' as const, optionId })),
  fc.constant({ kind: 'dont_know' as const }),
);

const spaces = fc.stringMatching(/^[ \u3000\t]{0,3}$/);
const toFullWidth = (s: string) =>
  s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
const toKatakana = (s: string) =>
  s.replace(/[ぁ-ん]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
/** Changes letter case per position, following the mask. */
const recase = (s: string, mask: boolean[]) =>
  [...s].map((c, i) => (mask[i % mask.length] ? c.toUpperCase() : c)).join('');
const caseMask = fc.array(fc.boolean(), { minLength: 1, maxLength: 12 });

describe('AC2: total and deterministic', () => {
  test('any key and any response give a consistent result, twice the same', () => {
    fc.assert(
      fc.property(anyKey, anyResponse, (key, response) => {
        const graded = grade(key, response);
        expect(grade(key, response)).toEqual(graded);
        expect(['correct', 'wrong', 'dont_know', 'alt_valid']).toContain(graded.result);
        expect(typeof graded.normalised).toBe('string');

        const hit = graded.result === 'correct' || graded.result === 'alt_valid';
        expect(graded.matched !== null).toBe(hit);
        if (graded.typoTolerated) expect([key.kind, graded.result]).toEqual(['meaning', 'correct']);
        if (graded.result === 'alt_valid') expect(key.kind).toBe('reading');
        if (hit) {
          const entries =
            key.kind === 'choice'
              ? [key.correctOptionId]
              : key.kind === 'reading' && graded.result === 'alt_valid'
                ? (key.alternatives ?? [])
                : key.accept;
          expect(entries).toContain(graded.matched);
        }
      }),
      { numRuns: 1000 },
    );
  });

  test('blank text and "I don\'t know" are dont_know for every key', () => {
    fc.assert(
      fc.property(anyKey, spaces, (key, blank) => {
        for (const response of [text(blank), { kind: 'dont_know' } as const]) {
          expect(grade(key, response)).toEqual({
            result: 'dont_know',
            normalised: '',
            matched: null,
            typoTolerated: false,
          });
        }
      }),
    );
  });
});

describe('accepted answers survive changes of case, width and spacing', () => {
  const meanings = [
    'sea',
    'to eat',
    'the ocean',
    'be late',
    'an egg',
    'T-shirt',
    "one's way",
    'to',
  ];
  test('AC4: meanings', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...meanings),
        caseMask,
        fc.boolean(),
        spaces,
        spaces,
        (accepted, mask, wide, outer, inner) => {
          const cased = recase(accepted, mask);
          const typed =
            outer + (wide ? toFullWidth(cased) : cased).replace(/ /g, ` ${inner}`) + outer;
          expect(grade({ kind: 'meaning', accept: meanings }, text(typed))).toMatchObject({
            result: 'correct',
            matched: accepted,
            typoTolerated: false,
          });
        },
      ),
    );
  });

  const readings: [string, string][] = [
    ['かいがい', 'kaigai'],
    ['たべる', 'taberu'],
    ['みょうにち', 'myounichi'],
    ['きって', 'kitte'],
    ['ほん', 'hon'],
    ['なまびーる', 'namabi-ru'],
  ];
  test('AC3: readings, in hiragana, katakana and romaji', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...readings),
        fc.constantFrom('hiragana', 'katakana', 'romaji', 'wide romaji'),
        caseMask,
        fc.array(spaces, { minLength: 1, maxLength: 12 }),
        ([kana, romaji], script, mask, gaps) => {
          const latin = recase(romaji, mask);
          const written = {
            hiragana: kana,
            katakana: toKatakana(kana),
            romaji: latin,
            'wide romaji': toFullWidth(latin),
          }[script];
          const typed = [...written].map((c, i) => c + (gaps[i % gaps.length] ?? '')).join('');
          expect(grade({ kind: 'reading', accept: [kana] }, text(typed))).toEqual({
            result: 'correct',
            normalised: kana,
            matched: kana,
            typoTolerated: false,
          });
        },
      ),
    );
  });
});

test('AC3: two different kana readings never match', () => {
  const kana = fc
    .array(fc.integer({ min: 0x3041, max: 0x3093 }), { minLength: 1, maxLength: 10 })
    .map((codes) => String.fromCharCode(...codes));
  // Also near pairs: the same reading with one kana replaced.
  const near = fc
    .tuple(kana, fc.nat(), fc.integer({ min: 0x3041, max: 0x3093 }))
    .map(([s, at, code]): [string, string] => {
      const i = at % s.length;
      return [s, s.slice(0, i) + String.fromCharCode(code) + s.slice(i + 1)];
    });
  fc.assert(
    fc.property(fc.oneof(near, fc.tuple(kana, kana)), ([accepted, typed]) => {
      fc.pre(accepted !== typed);
      expect(grade({ kind: 'reading', accept: [accepted] }, text(typed)).result).toBe('wrong');
    }),
  );
});

describe('AC4 and Q1: typing mistakes', () => {
  // A small alphabet makes swaps, repeats and near words common.
  const word = (minLength: number, maxLength: number) =>
    fc.string({ unit: fc.constantFrom('b', 'c', 'd', 'e'), minLength, maxLength });
  const edit = fc.record({
    op: fc.constantFrom('insert', 'delete', 'replace', 'swap'),
    at: fc.nat(),
    letter: fc.constantFrom('b', 'c', 'd', 'e'),
  });
  type Edit = { op: string; at: number; letter: string };
  const apply = (s: string, { op, at, letter }: Edit): string => {
    const i = at % s.length;
    if (op === 'insert') return s.slice(0, i) + letter + s.slice(i);
    if (op === 'delete') return s.slice(0, i) + s.slice(i + 1);
    if (op === 'replace') return s.slice(0, i) + letter + s.slice(i + 1);
    return s.slice(0, i) + s.slice(i + 1, i + 2) + s.slice(i, i + 1) + s.slice(i + 2);
  };
  const gradeWord = (accepted: string, typed: string) =>
    grade({ kind: 'meaning', accept: [accepted] }, text(typed));

  test('one edit is forgiven from 5 letters, two from 9', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.tuple(word(5, 8), fc.array(edit, { minLength: 1, maxLength: 1 })),
          fc.tuple(word(9, 14), fc.array(edit, { minLength: 1, maxLength: 2 })),
        ),
        ([accepted, edits]) => {
          const typed = edits.reduce(apply, accepted);
          expect(gradeWord(accepted, typed)).toMatchObject({
            result: 'correct',
            matched: accepted,
            typoTolerated: typed !== accepted,
          });
        },
      ),
      { numRuns: 1000 },
    );
  });

  test('no edit is forgiven up to 4 letters', () => {
    fc.assert(
      fc.property(word(2, 4), edit, (accepted, slip) => {
        const typed = apply(accepted, slip);
        fc.pre(typed !== accepted);
        expect(gradeWord(accepted, typed).result).toBe('wrong');
      }),
    );
  });

  test('a meaning in rejects is never correct unless it is also accepted', () => {
    fc.assert(
      fc.property(
        word(5, 12),
        fc.array(edit, { maxLength: 2 }),
        caseMask,
        spaces,
        (a, edits, mask, pad) => {
          const rejected = edits.reduce(apply, a);
          const typed = pad + recase(rejected, mask) + pad;
          const graded = grade({ kind: 'meaning', accept: [a], rejects: [rejected] }, text(typed));
          expect(graded.result).toBe(rejected === a ? 'correct' : 'wrong');
        },
      ),
      { numRuns: 1000 },
    );
  });
});
