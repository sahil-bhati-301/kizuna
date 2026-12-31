// W08-1 AC 2 to 6: worked examples with hand-computed distances and lengths.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { grade, GRADER_VERSION, type AnswerKey, type AnswerResponse } from './index.js';

const text = (value: string): AnswerResponse => ({ kind: 'text', text: value });
const meaning = (accept: string[], rejects?: string[]): AnswerKey =>
  rejects ? { kind: 'meaning', accept, rejects } : { kind: 'meaning', accept };
const reading = (accept: string[], alternatives?: string[]): AnswerKey =>
  alternatives ? { kind: 'reading', accept, altValid: alternatives } : { kind: 'reading', accept };
const choice: AnswerKey = { kind: 'choice', correctOptionId: 'opt-sea' };

const wrong = (normalised: string) => ({
  result: 'wrong',
  normalised,
  matched: null,
  typoTolerated: false,
});
const dontKnow = { result: 'dont_know', normalised: '', matched: null, typoTolerated: false };

test('AC2: GRADER_VERSION names the pinned WanaKana version', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    dependencies: { wanakana: string };
  };
  expect(GRADER_VERSION).toContain(`wanakana-${pkg.dependencies.wanakana}`);
});

describe('AC3: readings', () => {
  test.each([
    // [accepted, typed, normalised]
    ['かいがい', 'かいがい', 'かいがい'],
    ['かいがい', 'カイガイ', 'かいがい'],
    ['かいがい', 'ｶｲｶﾞｲ', 'かいがい'],
    ['かいがい', 'kaigai', 'かいがい'],
    ['かいがい', 'KAIGAI', 'かいがい'],
    ['かいがい', 'ｋａｉｇａｉ', 'かいがい'],
    ['かいがい', ' \u3000かい が\u3000い\t', 'かいがい'],
    ['カイガイ', 'かいがい', 'かいがい'],
    ['ほん', 'hon', 'ほん'],
    ['きんえん', "kin'en", 'きんえん'],
    ['きんえん', 'kin’en', 'きんえん'],
    ['しょう', 'shou', 'しょう'],
    ['きって', 'kitte', 'きって'],
    ['たべる', 'taberu', 'たべる'],
    ['なまビール', 'なまビール', 'なまびーる'],
    ['なまビール', 'なまびーる', 'なまびーる'],
    ['なまビール', 'namabi-ru', 'なまびーる'],
  ])('%s accepts %j', (accepted, typed, normalised) => {
    expect(grade(reading([accepted]), text(typed))).toEqual({
      result: 'correct',
      normalised,
      matched: accepted,
      typoTolerated: false,
    });
  });

  test.each([
    ['long vowel', 'しょう', 'しょ', 'しょ'],
    ['long vowel in romaji', 'しょう', 'sho', 'しょ'],
    ['long vowel added', 'しょ', 'しょう', 'しょう'],
    ['long vowel mark is not a vowel', 'なまビール', 'なまびいる', 'なまびいる'],
    ['small tsu', 'きって', 'きて', 'きて'],
    ['voicing', 'かぎ', 'かき', 'かき'],
    ['small kana', 'びょういん', 'びよういん', 'びよういん'],
    ['づ and ず', 'つづく', 'つずく', 'つずく'],
    ['okurigana missing', 'たべる', 'た', 'た'],
    ['one kana off in a long reading', 'みょうにち', 'みょうにし', 'みょうにし'],
    ['one kana missing in a long reading', 'おとうとさんたち', 'おとうとさんた', 'おとうとさんた'],
  ])('never forgives: %s', (_what, accepted, typed, normalised) => {
    expect(grade(reading([accepted]), text(typed))).toEqual(wrong(normalised));
  });
});

describe('AC4: meanings, exact after normalising', () => {
  test.each([
    ['sea', 'sea', 'sea'],
    ['sea', '  SEA ', 'sea'],
    ['sea', 'ＳＥＡ', 'sea'],
    ['sea', 'the sea', 'sea'],
    ['The Sea', 'sea', 'sea'],
    ['to eat', 'eat', 'eat'],
    ['eat', 'To  eat', 'eat'],
    ['dog', 'a dog', 'dog'],
    ['egg', 'an egg', 'egg'],
    ['to eat (a meal)', 'eat', 'eat'],
    ['sea', 'sea （ocean）', 'sea'],
    ['sea', 'sea!', 'sea'],
    ['sea', 'sea (', 'sea'],
    ['T-shirt', 't shirt', 't shirt'],
    ['be  late', 'be, late', 'be late'],
    ["one's", 'ones', 'ones'],
    ['ones', 'one’s', 'ones'],
    // An article is kept when it is the whole meaning.
    ['to', 'to', 'to'],
    ['the', 'The', 'the'],
    // The bracket content is kept when nothing else is there.
    ['(sea)', 'sea', 'sea'],
    ['sea', '(sea)', 'sea'],
  ])('%j accepts %j', (accepted, typed, normalised) => {
    expect(grade(meaning([accepted]), text(typed))).toEqual({
      result: 'correct',
      normalised,
      matched: accepted,
      typoTolerated: false,
    });
  });

  test.each([
    ['only one leading word is dropped', 'sea', 'to the sea', 'the sea'],
    ['no part-word is dropped', 'atre', 'theatre', 'theatre'],
    ['another meaning', 'sea', 'mountain', 'mountain'],
  ])('%s', (_what, accepted, typed, normalised) => {
    expect(grade(meaning([accepted]), text(typed))).toEqual(wrong(normalised));
  });

  test('any accepted meaning is enough, and the raw entry is reported', () => {
    expect(grade(meaning(['sea', 'The Ocean (deep)']), text('ocean'))).toEqual({
      result: 'correct',
      normalised: 'ocean',
      matched: 'The Ocean (deep)',
      typoTolerated: false,
    });
  });

  test('an exact match wins over an earlier near one', () => {
    expect(grade(meaning(['month', 'mouth']), text('mouth'))).toMatchObject({
      result: 'correct',
      matched: 'mouth',
      typoTolerated: false,
    });
  });
});

describe('AC4 and Q1: typing mistakes', () => {
  test.each([
    // [accepted, typed, distance]; letters of the accepted meaning decide the limit.
    ['water', 'watr', 1], // 5 letters
    ['water', 'watre', 1], // a swap is one mistake
    ['reason', 'raeson', 1],
    ['mountain', 'montain', 1], // 8 letters
    ['be late', 'be lste', 1], // 6 letters
    ['overseas', 'over seas', 1], // a space is a character of the compared text
    ['beautiful', 'beatiful', 1], // 9 letters
    ['beautiful', 'beatifull', 2],
    // cab -> bc: swap c and b after deleting a. Restricted (OSA) distance would be 3.
    ['vocabulary', 'vobculary', 2],
  ])('%j forgives %j (distance %i)', (accepted, typed) => {
    expect(grade(meaning([accepted]), text(typed))).toEqual({
      result: 'correct',
      normalised: typed,
      matched: accepted,
      typoTolerated: true,
    });
  });

  test.each([
    ['sea', 'see', '3 letters, distance 1'],
    ['hand', 'hnad', '4 letters, distance 1'],
    ['hand', 'hands', '4 accepted letters although 5 are typed'],
    ['go in', 'go on', '4 letters: the space does not count'],
    ['water', 'watxx', '5 letters, distance 2'],
    ['mountain', 'montan', '8 letters, distance 2'],
    ['mountain', 'mountainss', '8 accepted letters although 10 are typed'],
    ['one by one', 'one bi onn', '8 letters: the spaces do not count'],
    ['beautiful', 'beatifulll', '9 letters, distance 3'],
  ])('%j does not forgive %j (%s)', (accepted, typed) => {
    expect(grade(meaning([accepted]), text(typed))).toEqual(wrong(typed));
  });

  test.each(['1,000', '20,000', '100000', '10,00'])('a wrong number is no slip: %s', (typed) => {
    expect(grade(meaning(['10,000']), text(typed)).result).toBe('wrong');
  });

  test('a slip in a word beside a number is still forgiven', () => {
    expect(grade(meaning(['10,000 people']), text('10000 peple'))).toMatchObject({
      result: 'correct',
      typoTolerated: true,
    });
  });

  test('the limit uses the normalised accepted meaning', () => {
    // "to sew (cloth)" is 3 letters after normalising.
    expect(grade(meaning(['to sew (cloth)']), text('sow'))).toEqual(wrong('sow'));
  });

  test('matched is the closest accepted meaning', () => {
    // celebratins: 2 from celebration, 1 from celebrations.
    expect(grade(meaning(['celebration', 'celebrations']), text('celebratins'))).toMatchObject({
      result: 'correct',
      matched: 'celebrations',
      typoTolerated: true,
    });
  });

  test.each([
    [['season', 'reason'], 'season'],
    [['reason', 'season'], 'reason'],
  ])('on a tie matched is the first in the list: %j', (accept, matched) => {
    expect(grade(meaning(accept), text('eason'))).toMatchObject({
      result: 'correct',
      matched,
      typoTolerated: true,
    });
  });

  test.each([
    ['mouth', 'month'], // 口 and 月
    ['heaven', 'haven'],
    ['reason', 'season'],
  ])('%j: the meaning %j of another kanji is wrong, only because it is in rejects', (a, b) => {
    expect(grade(meaning([a], [b]), text(b))).toEqual(wrong(b));
    expect(grade(meaning([a], [`The ${b.toUpperCase()} (x)`]), text(b))).toEqual(wrong(b));
    expect(grade(meaning([a]), text(b))).toMatchObject({ result: 'correct', typoTolerated: true });
  });

  test('a slip that is not itself a rejected meaning is still forgiven', () => {
    expect(grade(meaning(['heaven'], ['haven']), text('heven'))).toMatchObject({
      result: 'correct',
      matched: 'heaven',
      typoTolerated: true,
    });
  });

  test('an entry in both accept and rejects counts as accepted', () => {
    expect(grade(meaning(['mouth', 'month'], ['month']), text('month'))).toEqual({
      result: 'correct',
      normalised: 'month',
      matched: 'month',
      typoTolerated: false,
    });
  });
});

describe('AC5 and Q2: several readings', () => {
  test.each(['あした', 'あす', 'みょうにち'])('明日 accepts %s', (typed) => {
    expect(grade(reading(['あした', 'あす', 'みょうにち']), text(typed))).toMatchObject({
      result: 'correct',
      matched: typed,
    });
  });

  test.each([
    ['人気 read as another entry', ['にんき'], ['ひとけ'], 'hitoke', 'ひとけ', 'ひとけ'],
    ["生 read with a kun'yomi", ['せい', 'しょう'], ['なま'], 'なま', 'なま', 'なま'],
    ['raw entry reported', ['せい'], ['ナマ'], 'なま', 'なま', 'ナマ'],
  ])('alt_valid: %s', (_what, accept, alternatives, typed, normalised, matched) => {
    expect(grade(reading(accept, alternatives), text(typed))).toEqual({
      result: 'alt_valid',
      normalised,
      matched,
      typoTolerated: false,
    });
  });

  test('accept is checked before alternatives', () => {
    expect(grade(reading(['せい'], ['せい', 'なま']), text('せい')).result).toBe('correct');
  });

  test('a near miss of an alternative is wrong', () => {
    expect(grade(reading(['にんき'], ['ひとけ']), text('ひとげ'))).toEqual(wrong('ひとげ'));
  });
});

describe('AC6: multiple choice and "I don\'t know"', () => {
  test('the right option', () => {
    expect(grade(choice, { kind: 'choice', optionId: 'opt-sea' })).toEqual({
      result: 'correct',
      normalised: 'opt-sea',
      matched: 'opt-sea',
      typoTolerated: false,
    });
  });

  test.each(['opt-month', 'OPT-SEA', ' opt-sea', '', '__proto__', 'constructor'])(
    'option %j is wrong',
    (optionId) => {
      expect(grade(choice, { kind: 'choice', optionId })).toEqual(wrong(optionId));
    },
  );

  const keys: [string, AnswerKey][] = [
    ['meaning', meaning(['sea'])],
    ['reading', reading(['うみ'])],
    ['choice', choice],
  ];

  test.each(keys)('dont_know for a %s key: button, empty and blank text', (_kind, key) => {
    expect(grade(key, { kind: 'dont_know' })).toEqual(dontKnow);
    for (const blank of ['', ' ', '\u3000', ' \t\n\u00a0']) {
      expect(grade(key, text(blank))).toEqual(dontKnow);
    }
  });

  test('the response kind must fit the key', () => {
    const misfit = { result: 'wrong', matched: null, typoTolerated: false };
    expect(grade(choice, text('opt-sea'))).toMatchObject(misfit);
    expect(grade(meaning(['sea']), { kind: 'choice', optionId: 'sea' })).toMatchObject(misfit);
    expect(grade(reading(['うみ']), { kind: 'choice', optionId: 'うみ' })).toMatchObject(misfit);
  });

  test('text that normalises to nothing is wrong, and an empty entry never matches', () => {
    expect(grade(meaning(['sea', '!!!', '', '(?)']), text('!!!'))).toEqual(wrong(''));
    expect(grade(reading(['うみ', '', ' ']), text('!!!'))).toMatchObject({
      result: 'wrong',
      matched: null,
    });
  });
});

describe('AC2: very long input is graded within a second', () => {
  const N = 100_000;
  const longTexts: [string, string][] = [
    ['latin letters', 'a'.repeat(N)],
    ['hiragana', 'あ'.repeat(N)],
    ['katakana', 'ア'.repeat(N)],
    ['kanji', '海'.repeat(N)],
    ['open brackets', '('.repeat(N)],
    ['bracket pairs', '()'.repeat(N / 2)],
    ['words', 'a '.repeat(N / 2)],
    ['spaces between letters', `x${' '.repeat(N)}x`],
    ['punctuation', '!'.repeat(N)],
    ['lone surrogates', '\ud800'.repeat(N)],
  ];
  const accept = ['beautiful', 'mountain', 'sea', 'overseas', 'water'];

  test.each(longTexts)('%s', (_what, value) => {
    for (const key of [meaning(accept, ['month']), reading(['かいがい'], ['うみ']), choice]) {
      const start = performance.now();
      const { result } = grade(key, text(value));
      expect(performance.now() - start).toBeLessThan(1000);
      expect(result).toBe('wrong');
    }
  });

  test('length alone does not make an answer wrong', () => {
    const gap = ' '.repeat(N);
    expect(grade(reading(['かいがい']), text(`かい${gap}がい`)).result).toBe('correct');
    expect(grade(meaning(['be late']), text(`be${gap}late`)).result).toBe('correct');
  });
});
