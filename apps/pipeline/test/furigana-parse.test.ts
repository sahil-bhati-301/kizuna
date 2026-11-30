/**
 * W02-3: JmdictFurigana line format `text|reading|furigana` (WP "Source file").
 * Segments are `i:kana` (one character) or `i-j:kana` (a span, inclusive); `;` separates them.
 * The source file starts with a UTF-8 BOM that must be stripped.
 *
 * Expected module: apps/pipeline/src/domain/furigana/index.ts
 *   parseFuriganaLine(line) -> { text, reading, segments: { start, end, kana }[] }
 *   parseJmdictFurigana(fileText) -> entries (BOM stripped, blank lines skipped)
 */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseFuriganaLine, parseJmdictFurigana } from '../src/domain/furigana/index.ts';

const at = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));

describe('parseFuriganaLine (unit)', () => {
  it('parses a span segment (jukujikun shape)', () => {
    expect(parseFuriganaLine('大人|おとな|0-1:おとな')).toEqual({
      text: '大人',
      reading: 'おとな',
      segments: [{ start: 0, end: 1, kana: 'おとな' }],
    });
  });

  it('parses one segment per kanji', () => {
    expect(parseFuriganaLine('学校|がっこう|0:がっ;1:こう')).toEqual({
      text: '学校',
      reading: 'がっこう',
      segments: [
        { start: 0, end: 0, kana: 'がっ' },
        { start: 1, end: 1, kana: 'こう' },
      ],
    });
  });

  it('keeps only kanji segments when the headword has okurigana', () => {
    expect(parseFuriganaLine('食べる|たべる|0:た')).toEqual({
      text: '食べる',
      reading: 'たべる',
      segments: [{ start: 0, end: 0, kana: 'た' }],
    });
  });

  it('indexes segments past leading kana', () => {
    expect(parseFuriganaLine('お茶|おちゃ|1:ちゃ').segments).toEqual([
      { start: 1, end: 1, kana: 'ちゃ' },
    ]);
  });
});

describe('parseJmdictFurigana (unit)', () => {
  it('strips the UTF-8 BOM and skips the trailing blank line', () => {
    const text = '\uFEFF〃|おなじ|0:おなじ\n人々|ひとびと|0:ひと;1:びと\n';
    const entries = parseJmdictFurigana(text);
    expect(entries.map((e) => e.text)).toEqual(['〃', '人々']);
    expect(entries[0]!.text.charCodeAt(0)).not.toBe(0xfeff);
  });

  it('parses the same without a BOM', () => {
    expect(parseJmdictFurigana('人々|ひとびと|0:ひと;1:びと\n')).toEqual(
      parseJmdictFurigana('\uFEFF人々|ひとびと|0:ひと;1:びと\n'),
    );
  });
});

// Full source (owner upload, 237,062 lines). Pinned gzipped later (WP): accept either name.
const TXT = at('../../../content/sources/JmdictFurigana.txt');
const GZ = at('../../../content/sources/JmdictFurigana.txt.gz');
const full = existsSync(GZ)
  ? gunzipSync(readFileSync(GZ)).toString('utf8')
  : existsSync(TXT)
    ? readFileSync(TXT, 'utf8')
    : undefined;

describe.skipIf(full === undefined)('full JmdictFurigana source (smoke)', () => {
  it('parses all 237,062 lines with the BOM stripped', () => {
    const entries = parseJmdictFurigana(full!);
    expect(entries).toHaveLength(237062);
    expect(entries[0]).toEqual({
      text: '〃',
      reading: 'おなじ',
      segments: [{ start: 0, end: 0, kana: 'おなじ' }],
    });
  });
});
