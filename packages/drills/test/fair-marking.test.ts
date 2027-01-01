// W11-5 AC 2, 4, 5 and 6 over real content: the curriculum words, school kanji and common words.
import { createSeededRng } from '@kizuna/kernel';
import { describe, expect, it } from 'vitest';
import { curriculumWords, generateExercise, grade, type AnswerKey } from '../src/index.js';
import { kanaWhileTyping } from '../src/grading/index.js';
import { normaliseMeaning } from '../src/grading/meaning.js';
import { fixtureRows, indexOf } from './fixture.js';

const rows = fixtureRows();
const ix = indexOf(rows);

const keyOf = (type: 'E1' | 'E4' | 'E5', itemId: string): AnswerKey =>
  generateExercise(ix, { type, input: 'typed', itemId }, createSeededRng(1)).key;
const gradeText = (key: AnswerKey, text: string) => grade(key, { kind: 'text', text });
const accepted = (key: AnswerKey): readonly string[] => (key.kind === 'choice' ? [] : key.accept);

/** Hepburn, each kana typed as it is written: ou, ei and uu stay, づ is du and ー is a hyphen. */
const SYLLABLES = new Map(
  `あ a い i う u え e お o か ka き ki く ku け ke こ ko が ga ぎ gi ぐ gu げ ge ご go
   さ sa し shi す su せ se そ so ざ za じ ji ず zu ぜ ze ぞ zo
   た ta ち chi つ tsu て te と to だ da ぢ di づ du で de ど do
   な na に ni ぬ nu ね ne の no は ha ひ hi ふ fu へ he ほ ho
   ば ba び bi ぶ bu べ be ぼ bo ぱ pa ぴ pi ぷ pu ぺ pe ぽ po
   ま ma み mi む mu め me も mo や ya ゆ yu よ yo
   ら ra り ri る ru れ re ろ ro わ wa を wo ー -
   きゃ kya きゅ kyu きょ kyo ぎゃ gya ぎゅ gyu ぎょ gyo しゃ sha しゅ shu しょ sho
   じゃ ja じゅ ju じょ jo ちゃ cha ちゅ chu ちょ cho にゃ nya にゅ nyu にょ nyo
   ひゃ hya ひゅ hyu ひょ hyo びゃ bya びゅ byu びょ byo ぴゃ pya ぴゅ pyu ぴょ pyo
   みゃ mya みゅ myu みょ myo りゃ rya りゅ ryu りょ ryo`
    .trim()
    .split(/\s+/)
    .reduce<[string, string][]>((pairs, part, i, all) => {
      if (i % 2 === 1) pairs.push([all[i - 1]!, part]);
      return pairs;
    }, []),
);

const hiragana = (kana: string): string =>
  kana.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

type Style = 'one n' | 'final nn' | 'nn before consonants too';

function romaji(kana: string, style: Style): string {
  const units = hiragana(kana).match(/.[ゃゅょ]?/gu) ?? [];
  const latin = units.map((unit) => {
    if (unit === 'ん' || unit === 'っ') return unit;
    const syllable = SYLLABLES.get(unit);
    if (syllable === undefined) throw new Error(`no romaji for ${unit} in ${kana}`);
    return syllable;
  });
  return latin
    .map((part, i) => {
      const next = latin[i + 1];
      if (part === 'っ') {
        if (next === undefined || !/^[a-z]/.test(next)) throw new Error(`っ in ${kana}`);
        return next.startsWith('ch') ? 't' : next.charAt(0);
      }
      if (part !== 'ん') return part;
      if (next === undefined) return style === 'one n' ? 'n' : 'nn';
      if (/^[aiueoy]/.test(next)) return "n'";
      // んにゃ stays nnya: only nnn before a vowel is agreed.
      return style === 'nn before consonants too' && !next.startsWith('ny') ? 'nn' : 'n';
    })
    .join('');
}

/** Every kana form of every curriculum word, with the key of its reading question. */
const readings = curriculumWords(ix).flatMap(({ itemId }) => {
  const key = keyOf('E4', itemId);
  return accepted(key).map((kana) => ({ key, kana }));
});
const styles: Style[] = ['one n', 'final nn', 'nn before consonants too'];

describe('the romaji of this test', () => {
  it.each([
    ['ほん', 'hon', 'honn', 'honn'],
    ['おんな', 'onna', 'onna', 'onnna'],
    ['げんいん', "gen'in", "gen'inn", "gen'inn"],
    ['いっち', 'itchi', 'itchi', 'itchi'],
    ['けっこんしき', 'kekkonshiki', 'kekkonshiki', 'kekkonnshiki'],
    ['ビール', 'bi-ru', 'bi-ru', 'bi-ru'],
    ['つづき', 'tsuduki', 'tsuduki', 'tsuduki'],
  ])('%s', (kana, ...typed) => {
    expect(styles.map((style) => romaji(kana, style))).toEqual(typed);
  });

  it('covers many words, with every difficult kind', () => {
    expect(readings.length).toBeGreaterThan(1500);
    for (const kind of [/ん$/, /ん[あ-お]/, /んや|んゆ|んよ/, /ん[な-の]/, /っち/, /づ/])
      expect(
        readings.some((r) => kind.test(r.kana)),
        String(kind),
      ).toBe(true);
  });
});

describe('AC2: every curriculum word can be typed in romaji', () => {
  it.each(styles)('%s', (style) => {
    const failed = readings.flatMap(({ key, kana }) => {
      const typed = romaji(kana, style);
      const { result, normalised } = gradeText(key, typed);
      const ok = result === 'correct' && normalised === hiragana(kana);
      return ok ? [] : [`${kana}: ${typed} gives ${normalised}`];
    });
    expect(failed).toEqual([]);
  });
});

describe('AC6: typing key by key gives the same as marking the whole text', () => {
  it.each(styles)('%s', (style) => {
    const failed = readings.flatMap(({ key, kana }) => {
      const typed = romaji(kana, style);
      const field = [...typed].reduce((text, char) => kanaWhileTyping(text + char), '');
      const finished = gradeText(key, field);
      const ok =
        finished.result === 'correct' &&
        finished.normalised === hiragana(kana) &&
        finished.normalised === gradeText(key, typed).normalised;
      return ok ? [] : [`${kana}: ${typed} leaves ${field}`];
    });
    expect(failed).toEqual([]);
  });
});

describe("AC4 and 5: another item's meaning", () => {
  it('原: "plains" is a meaning of 野, so it is wrong', () => {
    const key = keyOf('E1', '原');
    expect(accepted(key)).toContain('plain');
    expect(accepted(key)).not.toContain('plains');
    expect(accepted(keyOf('E1', '野'))).toContain('plains');
    expect(gradeText(key, 'plains').result).toBe('wrong');
    expect(gradeText(key, 'plain').result).toBe('correct');
    // No other kanji has this plural.
    expect(gradeText(key, 'meadows')).toMatchObject({ matched: 'meadow', typoTolerated: false });
  });

  it('目: "eyes" is right', () => {
    expect(gradeText(keyOf('E1', '目'), 'eyes')).toMatchObject({
      result: 'correct',
      matched: 'eye',
      typoTolerated: false,
    });
  });

  /** One shared form for texts that differ by a plural: too wide is fine, it only picks pairs. */
  const stem = (text: string) => text.replace(/(?:ies|ie|y)$/, 'i').replace(/e?s$|e$/, '');
  /** Texts that share one of these differ by a plural or by one typing mistake. */
  const signs = (text: string): Set<string> => {
    const american = text.replaceAll('our', 'or').replace(/tre\b/g, 'ter');
    return new Set([
      `${stem(american)}|`,
      text,
      american,
      ...[...text].map((_, i) => text.slice(0, i) + text.slice(i + 1)),
    ]);
  };

  const school = rows.kanji.map((k) => k.literal);
  const common = rows.word.filter((w) => w.isCommon).map((w) => String(w.entSeq));
  it.each([
    ['kanji', 'E1', school],
    ['common words', 'E5', common],
  ] as const)(
    'is never right unless it is accepted or spelt the same: %s',
    (_what, type, ids) => {
      const keys = ids.map((id) => keyOf(type, id));
      const bySign = new Map<string, Set<string>>();
      for (const text of new Set(keys.flatMap((key) => accepted(key).map(normaliseMeaning))))
        for (const sign of signs(text)) {
          const group = bySign.get(sign) ?? new Set();
          bySign.set(sign, group.add(text));
        }

      let compared = 0;
      const forgiven: string[] = [];
      for (const key of keys) {
        const own = new Set(accepted(key).map(normaliseMeaning));
        const others = new Set(
          [...own].flatMap((m) => [...signs(m)].flatMap((sign) => [...(bySign.get(sign) ?? [])])),
        );
        for (const other of others) {
          if (own.has(other)) continue;
          compared++;
          if (gradeText(key, other).result !== 'correct') continue;
          // Only an exact match or another spelling wins over `rejects`.
          const strict: AnswerKey = { kind: 'meaning', accept: accepted(key), rejects: [other] };
          if (gradeText(strict, other).result !== 'correct')
            forgiven.push(`${accepted(key)[0]}: ${other}`);
        }
      }
      expect(compared).toBeGreaterThan(300);
      expect(forgiven).toEqual([]);
    },
    20_000,
  );
});
