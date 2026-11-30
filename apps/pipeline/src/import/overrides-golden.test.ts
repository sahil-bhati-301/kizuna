/** W03-3 test plan, golden: fixture rows + two override files → rows, byte-compared. */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { expect, it } from 'vitest';
import { stringify } from './json.ts';
import { applyOverrides, validateOverrideFiles } from '../domain/overrides/index.ts';
import type { Tables } from '../domain/overrides/index.ts';

const P = { source: 'kanjidic2', sourceVersion: '2026-331', license: 'CC BY-SA 4.0' };
const fixture: Tables = {
  kanji: [
    { literal: '持', codepoint: 0x6301, strokes: 10, grade: 3, ...P },
    { literal: '食', codepoint: 0x98df, strokes: 9, grade: 2, ...P },
    { literal: '井', codepoint: 0x4e95, strokes: 4, grade: null, ...P },
  ],
  kradfile: [
    {
      literal: '井',
      codepoint: 0x4e95,
      components: [
        { component: '一', radical: 1 },
        { component: '田', radical: null },
      ],
      ...P,
    },
  ],
};

const strokesFile = `overrides:
  - id: strokes:U+6301
    target: { table: kanji, key: { literal: 持 } }
    op: set
    field: strokes
    value: 9
    reason: Standard form has nine strokes
    author: owner
  - id: add:U+6728
    target: { table: kanji, key: { literal: 木 } }
    op: add
    row: { literal: 木, codepoint: 26408, strokes: 4, radicalNumber: 75, isJoyo: true, meanings: [], source: manual, sourceVersion: n/a, license: CC0 }
    reason: Missing from the import
    author: owner
`;
const otherFile = `overrides:
  - id: krad:U+4E95:remove
    target: { table: kradfile, key: { literal: 井 } }
    op: set
    field: components
    remove: { component: 一 }
    reason: KanjiVG does not draw it
    author: reviewer
  - id: remove:U+98DF
    target: { table: kanji, key: { literal: 食 } }
    op: remove
    reason: Test removal
    author: reviewer
`;

it('matches the golden file byte for byte', async () => {
  const overrides = validateOverrideFiles([
    { name: 'b-review.yaml', doc: parse(otherFile) },
    { name: 'a-hand.yaml', doc: parse(strokesFile) },
  ]);
  const { tables, applied } = applyOverrides(fixture, overrides);
  const text = `${stringify({ tables, applied })}\n`;
  const path = join(dirname(fileURLToPath(import.meta.url)), '__golden__/overrides.json');
  if (process.env.UPDATE_GOLDEN) await writeFile(path, text);
  expect(text).toBe(await readFile(path, 'utf8'));
});
