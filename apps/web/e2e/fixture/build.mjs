// Rewrites release.json: a small content release for the browser tests, cut from a built one
// (`pnpm --filter @kizuna/pipeline release:build`). Usage, from the repo root:
// node apps/web/e2e/fixture/build.mjs [release.json.gz]
/* global console, process, URL */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const KANJI = [...'日一人年大十二本中長出三時行見月'];
const WORDS_PER_KANJI = 3;

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const source = process.argv[2] ?? here('../../../pipeline/dist/release/0.1.1/release.json.gz');
const { manifest, tables } = JSON.parse(gunzipSync(readFileSync(source)));

const picked = new Set(KANJI);
const kanjiOf = (text) => [...text].filter((c) => /\p{Script=Han}/u.test(c));
const count = new Map();
const words = tables.word
  .filter((w) => w.isCommon && w.freqRank !== null)
  .sort((a, b) => a.freqRank - b.freqRank)
  .filter((w) => {
    const own = kanjiOf(w.headword);
    if (own.length === 0 || !own.every((k) => picked.has(k))) return false;
    if (own.every((k) => (count.get(k) ?? 0) >= WORDS_PER_KANJI)) return false;
    own.forEach((k) => count.set(k, (count.get(k) ?? 0) + 1));
    return true;
  })
  .map((w) => ({
    ...w,
    senses: w.senses
      .map((s) => ({ ...s, glosses: s.glosses.filter((g) => g.lang === 'eng') }))
      .filter((s) => s.glosses.length > 0),
  }));
const wordIds = new Set(words.map((w) => w.entSeq));
const kanjiComponents = tables.kanji_component.filter((c) => picked.has(c.kanjiLiteral));
const slugs = new Set(kanjiComponents.map((c) => c.componentSlug));

const release = {
  manifest: { ...manifest, semver: '0.0.0-e2e' },
  tables: {
    radical: tables.radical,
    kanji: tables.kanji.filter((k) => picked.has(k.literal)),
    component: tables.component
      .filter((c) => slugs.has(c.slug))
      .map((c) => ({ ...c, kanjiLiteral: picked.has(c.kanjiLiteral) ? c.kanjiLiteral : null })),
    kanji_component: kanjiComponents,
    reading: tables.reading.filter((r) => picked.has(r.kanjiLiteral)),
    word: words,
    word_kanji: tables.word_kanji.filter((k) => wordIds.has(k.wordEntSeq)),
    item_keyword: tables.item_keyword.filter((k) => k.itemType === 'kanji' && picked.has(k.itemId)),
  },
};
const rows = Object.entries(release.tables)
  .map(([name, list]) => `"${name}":[\n${list.map((r) => JSON.stringify(r)).join(',\n')}\n]`)
  .join(',\n');
const json = `{"manifest":${JSON.stringify(release.manifest)},\n"tables":{\n${rows}\n}}\n`;
writeFileSync(here('release.json'), json);
console.log(`${picked.size} kanji, ${words.length} words, ${json.length} bytes`);
