// W11-5 AC 1 and 3 to 6: fair marking of romaji, British and American spelling, and plurals.
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { toHiragana } from 'wanakana';
import {
  grade,
  GRADER_VERSION,
  kanaWhileTyping,
  type AnswerKey,
  type AnswerResponse,
} from './index.js';

const text = (value: string): AnswerResponse => ({ kind: 'text', text: value });
const reading = (accept: string[]): AnswerKey => ({ kind: 'reading', accept });
const meaning = (accept: string[], rejects: string[] = []): AnswerKey => ({
  kind: 'meaning',
  accept,
  rejects,
});
const right = (normalised: string, matched: string) => ({
  result: 'correct',
  normalised,
  matched,
  typoTolerated: false,
});
const wrong = (normalised: string) => ({
  result: 'wrong',
  normalised,
  matched: null,
  typoTolerated: false,
});
/** What a reading field holds after typing the keys one by one. */
const typeKeys = (keys: string): string =>
  [...keys].reduce((field, key) => kanaWhileTyping(field + key), '');

const ROMAJI: [typed: string, kana: string][] = [
  // nn at the end
  ['nn', 'ん'],
  ['honn', 'ほん'],
  ['sennsei', 'せんせい'],
  // nn before a consonant
  ['honnmono', 'ほんもの'],
  ['kanntann', 'かんたん'],
  // nn before a vowel or y
  ['onna', 'おんな'],
  ['annai', 'あんない'],
  ['konnichiha', 'こんにちは'],
  ['konnyaku', 'こんにゃく'],
  ['shinnyuu', 'しんにゅう'],
  ['honnya', 'ほんにゃ'],
  // nnn before a vowel
  ['onnna', 'おんな'],
  ['konnnichiha', 'こんにちは'],
  // tch
  ['itchi', 'いっち'],
  ['matcha', 'まっちゃ'],
  ['kotchi', 'こっち'],
  // As before
  ['icchi', 'いっち'],
  ['hon', 'ほん'],
  ['kantan', 'かんたん'],
  ['kinen', 'きねん'],
  ["kin'en", 'きんえん'],
  ['kin’en', 'きんえん'],
  ["hon'ya", 'ほんや'],
  ["kon'nichiha", 'こんにちは'],
  ['konyaku', 'こにゃく'],
  ['tsuduku', 'つづく'],
  ['namabi-ru', 'なまびーる'],
];

describe('AC1: readings in romaji', () => {
  test.each(ROMAJI)('%j is %s', (typed, kana) => {
    for (const written of [typed, typed.toUpperCase(), toFullWidth(typed), ` ${typed} `])
      expect(grade(reading([kana]), text(written)), written).toEqual(right(kana, kana));
  });

  test.each([
    ['ほn', 'ほん'],
    ['ほnn', 'ほん'],
    ['おんna', 'おんな'],
  ])('kana and romaji together: %j is %s', (typed, kana) => {
    expect(grade(reading([kana]), text(typed))).toEqual(right(kana, kana));
  });

  test.each([
    ['ほんや', 'honnya', 'ほんにゃ'],
    ['おんあ', 'onna', 'おんな'],
    ['つづく', 'tsuzuku', 'つずく'],
    ['いっち', 'ichi', 'いち'],
  ])('%s is not %j', (accepted, typed, normalised) => {
    expect(grade(reading([accepted]), text(typed))).toEqual(wrong(normalised));
  });

  test('kana input gives the same result as before', () => {
    const kana = fc.oneof(
      fc.integer({ min: 0x3041, max: 0x3093 }),
      fc.integer({ min: 0x30a1, max: 0x30f4 }),
      fc.constant(0x30fc),
    );
    fc.assert(
      fc.property(fc.array(kana, { minLength: 1, maxLength: 20 }), (codes) => {
        const typed = String.fromCharCode(...codes);
        const before = toHiragana(typed, { convertLongVowelMark: false });
        expect(grade(reading(['x']), text(typed)).normalised).toBe(before);
      }),
    );
  });
});

function toFullWidth(s: string): string {
  return s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
}

describe('AC3: British and American spelling', () => {
  test.each([
    ['centre', 'center'],
    ['theatre', 'theater'],
    ['colour', 'color'],
    ['harbour', 'harbor'],
    ['neighbour', 'neighbor'],
    ['honour', 'honor'],
    ['labour', 'labor'],
    ['favour', 'favor'],
    ['grey', 'gray'],
    ['defence', 'defense'],
  ])('%s and %s are the same word, also inside a longer meaning', (british, american) => {
    for (const [accepted, typed] of [
      [british, american],
      [american, british],
    ] as const) {
      expect(grade(meaning([accepted]), text(typed))).toEqual(right(typed, accepted));
      const long = `The Old ${accepted} (x)`;
      expect(grade(meaning([long]), text(`old ${typed}`))).toEqual(right(`old ${typed}`, long));
    }
  });

  test('"city centre" is "city center"', () => {
    expect(grade(meaning(['city center']), text('City Centre'))).toEqual(
      right('city centre', 'city center'),
    );
  });

  test.each([
    ['tire', 'tyre'],
    ['check', 'cheque'],
    ['draft', 'draught'],
  ])('%s and %s stay two words', (a, b) => {
    expect(grade(meaning([a]), text(b))).toEqual(wrong(b));
    expect(grade(meaning([b]), text(a)).result).toBe('wrong');
  });

  test('an exact entry wins over another spelling of an earlier one', () => {
    expect(grade(meaning(['center', 'centre']), text('centre'))).toEqual(right('centre', 'centre'));
  });

  test('another spelling wins over an earlier plural', () => {
    expect(grade(meaning(['colours', 'color']), text('colour'))).toEqual(right('colour', 'color'));
  });

  test('an accepted spelling wins over rejects', () => {
    expect(grade(meaning(['center'], ['centre']), text('centre'))).toEqual(
      right('centre', 'center'),
    );
  });

  test('rejects compare in both spellings', () => {
    expect(grade(meaning(['colors'], ['color']), text('colour'))).toEqual(wrong('colour'));
    expect(grade(meaning(['honours'], ['honour']), text('honor'))).toEqual(wrong('honor'));
  });
});

describe('AC4: plurals', () => {
  test.each([
    ['eye', 'eyes'],
    ['hand', 'hands'],
    ['box', 'boxes'],
    ['dish', 'dishes'],
    ['church', 'churches'],
    ['city', 'cities'],
    ['mountain', 'mountains'],
  ])('%s and %s, both ways', (one, many) => {
    expect(grade(meaning([one]), text(many))).toEqual(right(many, one));
    expect(grade(meaning([many]), text(one))).toEqual(right(one, many));
  });

  test('a leading article and a bracketed note do not count as words', () => {
    expect(grade(meaning(['the Eye (body)']), text('eyes'))).toEqual(
      right('eyes', 'the Eye (body)'),
    );
  });

  test('spelling and plural together', () => {
    expect(grade(meaning(['color']), text('colours'))).toEqual(right('colours', 'color'));
    expect(grade(meaning(['colours']), text('color'))).toEqual(right('color', 'colours'));
  });

  test.each([
    ['go in', 'go ins'],
    ['in use', 'in uses'],
  ])('only one-word meanings: %j is not forgivingly %j', (accepted, typed) => {
    // "in use" has 5 letters, so there it is a typing mistake, not a plural.
    const graded = grade(meaning([accepted]), text(typed));
    expect(graded.result === 'correct' && !graded.typoTolerated).toBe(false);
  });

  test.each([
    ['10', '10s'],
    ['60s', '60'],
    ['3d', '3ds'],
  ])('never with digits: %j is not %j', (accepted, typed) => {
    expect(grade(meaning([accepted]), text(typed))).toEqual(wrong(typed));
  });

  test('a plural in rejects is wrong, unless it is also accepted', () => {
    expect(grade(meaning(['eye'], ['eyes']), text('eyes'))).toEqual(wrong('eyes'));
    expect(grade(meaning(['plain'], ['plains']), text('plains'))).toEqual(wrong('plains'));
    expect(grade(meaning(['plain', 'plains'], ['plains']), text('plains'))).toEqual(
      right('plains', 'plains'),
    );
  });

  test('a plural wins over a typing mistake in an earlier meaning', () => {
    // horse is one letter from house, and so is houses.
    expect(grade(meaning(['horse', 'houses']), text('house'))).toEqual(right('house', 'houses'));
  });
});

describe('AC5: the grader', () => {
  test('has a new version', () => {
    expect(GRADER_VERSION).not.toBe('grading-1/wanakana-5.3.1');
  });

  test('normalises the key as it does the answer', () => {
    expect(grade(reading(['honn']), text('ほん'))).toEqual(right('ほん', 'honn'));
    expect(grade(reading(['itchi']), text('イッチ'))).toEqual(right('いっち', 'itchi'));
  });

  const forms = ['colour', 'color', 'colours', 'colors', 'eye', 'eyes', 'city centre'];
  test('never forgives a wrong digit, whatever the spelling or number', () => {
    const number = fc.integer({ min: 0, max: 20000 });
    fc.assert(
      fc.property(
        number,
        number,
        fc.constantFrom(...forms),
        fc.constantFrom(...forms),
        (a, b, accepted, typed) => {
          fc.pre(a !== b);
          expect(grade(meaning([`${a} ${accepted}`]), text(`${b} ${typed}`)).result).toBe('wrong');
          expect(grade(meaning([`${a}s`]), text(`${b}`)).result).toBe('wrong');
        },
      ),
    );
  });

  test('a rejected meaning is never right, unless it is accepted or spelt like an accepted one', () => {
    const word = fc.constantFrom(...forms, 'centre', 'center', 'centres', 'cities', 'city', 'eyed');
    const american = (s: string) => s.replace('colour', 'color').replace('centre', 'center');
    fc.assert(
      fc.property(fc.array(word, { minLength: 1, maxLength: 3 }), word, (accept, typed) => {
        const accepted = accept.map(american).includes(american(typed));
        expect(grade(meaning(accept, [typed]), text(typed)).result).toBe(
          accepted ? 'correct' : 'wrong',
        );
      }),
      { numRuns: 500 },
    );
  });
});

describe('AC6: kana while typing', () => {
  test.each([
    ['', ''],
    ['n', 'n'],
    ['k', 'k'],
    ['nn', 'nn'],
    ['ky', 'ky'],
    ['sh', 'sh'],
    ['hok', 'ほk'],
    ['hon', 'ほn'],
    ['honn', 'ほnn'],
    ['ほnn', 'ほnn'],
    ['ka', 'か'],
    ['おnna', 'おんな'],
    ['ひらがな', 'ひらがな'],
  ])('%j becomes %j', (typed, field) => {
    expect(kanaWhileTyping(typed)).toBe(field);
  });

  test.each([
    ['onna', 'おんな'],
    ['onnna', 'おんな'],
    ['honnya', 'ほんにゃ'],
    ['konnyaku', 'こんにゃく'],
    ['konnichiha', 'こんにちは'],
    ['konnnichiha', 'こんにちは'],
    ['itchi', 'いっち'],
    ['kitte', 'きって'],
    ["kin'enn", 'きんえnn'],
    ['namabi-ru', 'なまびーる'],
  ])('%j key by key ends as %s', (keys, field) => {
    expect(typeKeys(keys)).toBe(field);
  });

  test.each(ROMAJI)('%j key by key, then graded, is %s', (keys, kana) => {
    const key = reading([kana]);
    expect(grade(key, text(typeKeys(keys)))).toEqual(right(kana, kana));
    const capital = keys.charAt(0).toUpperCase() + keys.slice(1);
    expect(grade(key, text(typeKeys(capital)))).toEqual(right(kana, kana));
  });

  test('pure and total: any text gives a text, twice the same', () => {
    const anyText = fc.oneof(
      fc.string({ unit: 'binary' }),
      fc.array(fc.integer({ min: 0, max: 0xffff })).map((units) => String.fromCharCode(...units)),
      fc.string({ unit: fc.constantFrom('n', 'N', "'", 't', 'c', 'h', 'y', 'a', '-', 'ん', 'っ') }),
      fc.constantFrom('__proto__', 'constructor', '\ud800'),
    );
    fc.assert(
      fc.property(anyText, (typed) => {
        const field = kanaWhileTyping(typed);
        expect(typeof field).toBe('string');
        expect(kanaWhileTyping(typed)).toBe(field);
      }),
      { numRuns: 1000 },
    );
  });
});

describe('AC5 and 6: very long input is handled within a second', () => {
  const N = 100_000;
  const repeat = (unit: string) => unit.repeat(Math.ceil(N / unit.length));
  test.each(['n', "n'", 'nna', 'tch', 'ん', 'a', 's', 'es', 'colour ', 'ほn'])('%j', (unit) => {
    for (const long of [repeat(unit), `${repeat(unit)}x`]) {
      for (const run of [
        () => grade(reading(['ほん']), text(long)).result,
        () => grade(meaning(['color', 'eye', 'city centre'], ['plains']), text(long)).result,
      ]) {
        const start = performance.now();
        const result = run();
        expect(performance.now() - start).toBeLessThan(1000);
        expect(result).toBe('wrong');
      }
      const start = performance.now();
      const field = kanaWhileTyping(long);
      expect(performance.now() - start).toBeLessThan(1000);
      expect(typeof field).toBe('string');
    }
  });
});
