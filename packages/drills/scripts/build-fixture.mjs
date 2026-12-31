// Rewrites test/fixtures/release.json.gz from a built release (`pnpm --filter @kizuna/pipeline
// release:build`): every school kanji and the most common words, with only the columns that the
// exercises read. Usage: node packages/drills/scripts/build-fixture.mjs [release.json.gz]
/* global console, process, URL */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const MAX_WORD_RANK = 2500;
/** Kept whatever their rank: 生物 and 辛い (two entries each). */
const EXTRA_WORDS = new Set([1379430, 1379440, 1365850, 1365860]);

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const source = process.argv[2] ?? here('../../../apps/pipeline/dist/release/0.1.1/release.json.gz');
const { tables, manifest } = JSON.parse(gunzipSync(readFileSync(source)));

const kanji = tables.kanji.filter((k) => k.isJoyo);
const school = new Set(kanji.map((k) => k.literal));
const forms = (w) => [
  w.headword,
  ...w.altForms.filter((f) => f.kind === 'kanji').map((f) => f.text),
];
const picked = tables.word.filter(
  (w) => EXTRA_WORDS.has(w.entSeq) || (w.isCommon && w.freqRank <= MAX_WORD_RANK),
);
const spellings = new Set(picked.map((w) => w.headword));
const words = tables.word.filter((w) => forms(w).some((f) => spellings.has(f)));
const wordIds = new Set(words.map((w) => w.entSeq));
const parts = tables.kanji_component.filter((c) => school.has(c.kanjiLiteral));
const slugs = new Set(parts.map((c) => c.componentSlug));

const fixture = {
  // Sources and licences: KANJIDIC2 and JMdict (EDRDG, CC BY-SA 4.0), our own keywords.
  semver: manifest.semver,
  kanji: kanji.map(({ literal, grade, freqRank, meanings }) => ({
    literal,
    grade,
    freqRank,
    meanings: meanings.filter((m) => m.lang === 'en' || m.lang === 'fr'),
  })),
  keyword: tables.item_keyword
    .filter((k) => k.itemType === 'kanji' && school.has(k.itemId))
    .map((k) => [k.itemId, k.keyword]),
  reading: tables.reading
    .filter((r) => school.has(r.kanjiLiteral) && r.isCore)
    .map(({ id, kanjiLiteral, kind, kana, okurigana, isPrimaryOfKind, usageWeight }) => ({
      id,
      kanjiLiteral,
      kind,
      kana,
      okurigana,
      isPrimaryOfKind,
      usageWeight,
    })),
  word: words.map(({ entSeq, headword, kana, altForms, senses, freqRank, isCommon }) => ({
    entSeq,
    headword,
    kana,
    altForms: altForms.map(({ kind, text, info }) => ({ kind, text, info })),
    senses: senses
      .map((s) => ({ glosses: s.glosses.filter((g) => g.lang === 'eng' || g.lang === 'fre') }))
      .filter((s) => s.glosses.length > 0),
    freqRank,
    isCommon,
  })),
  wordKanji: tables.word_kanji
    .filter((k) => wordIds.has(k.wordEntSeq))
    .map((k) => [k.wordEntSeq, k.position, k.kanjiLiteral, k.readingId]),
  // KanjiVG (CC BY-SA 3.0): the parts of each school kanji, and the kanji that a part is.
  kanjiComponent: parts.map((c) => [c.kanjiLiteral, c.componentSlug, c.depth]),
  component: tables.component
    .filter((c) => c.kanjiLiteral !== null && slugs.has(c.slug))
    .map((c) => [c.slug, c.kanjiLiteral]),
  lookAlike: tables.relation
    .filter((r) => r.kind === 'visual_similar' && school.has(r.fromId) && school.has(r.toId))
    .map((r) => [r.fromId, r.toId, r.weight]),
};
const out = here('../test/fixtures/release.json.gz');
writeFileSync(out, gzipSync(JSON.stringify(fixture), { level: 9 }));
console.log(`${out}: ${kanji.length} kanji, ${words.length} words`);
