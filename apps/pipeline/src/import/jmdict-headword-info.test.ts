/** W02-3 D1: the headword's ke_inf codes pass through the JMdict parser (Q3 needs `ateji`). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { importJmdict } from './index.ts';

const xml = readFileSync(
  fileURLToPath(new URL('../../test/fixtures/jmdict-excerpt.xml', import.meta.url)),
  'utf8',
);
const PROVENANCE = { source: 'jmdict', sourceVersion: 'test', license: 'CC BY-SA 4.0' };

describe('headwordInfo (W02-3 D1)', () => {
  it('carries the chosen kanji headword ke_inf codes, empty otherwise', async () => {
    const { words } = await importJmdict([xml], PROVENANCE);
    const info = (id: number) => words.find((w) => w.entSeq === id)!.headwordInfo;
    expect(info(1000130)).toEqual(['ateji', 'oK']); // 珈琲
    expect(info(1000100)).toEqual([]); // 食べる (the rK form is not the headword)
    expect(info(1000120)).toEqual([]); // ありがとう, kana headword
  });
});
