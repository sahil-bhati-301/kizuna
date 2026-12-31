/**
 * W03-7 tests: refusal (AC 1), chunk layout and manifest (AC 1), stroke SVGs (AC 2), attribution
 * (AC 3), dataset filter (AC 4), determinism (AC 5), every row in exactly one chunk, golden tree.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { RELEASE_TABLES } from '../release/tables.ts';
import type { Row } from '../release/tables.ts';
import { buildRelease } from '../release/build.ts';
import type { Release } from '../release/build.ts';
import { fixtureIo } from '../release/fixture.ts';
import { validationHook } from '../release/report.ts';
import type { ValidationReport } from '../domain/validate/index.ts';
import { buildAttribution } from './attribution.ts';
import { buildChunks, CHUNK_SIZE, jsonBytes, sha256Hex } from './chunks.ts';
import { DATASET_TABLES, datasetTables } from './dataset.ts';
import { PublishRefusedError, publish } from './publish.ts';
import { tarBytes, tarGz } from './tar.ts';
import { kanjivgBodies, strokeSvg } from './svg.ts';
import { buildWebIndex, webFilePaths } from './web-index.ts';

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), '__golden__/publish-fixture.txt');

const KANJIDIC = { source: 'kanjidic2', sourceVersion: 'v', license: 'CC BY-SA 4.0' };

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<kanjivg xmlns:kvg='http://kanjivg.tagaini.net'>
<kanji id="kvg:kanji_065e5">
<g id="kvg:065e5" kvg:element="日">
\t<path id="kvg:065e5-s1" d="M1,1"/>
</g>
</kanji>
<kanji id="kvg:kanji_0672c">
<g id="kvg:0672c" kvg:element="本">
\t<path id="kvg:0672c-s1" d="M2,2"/>
</g>
</kanji>
</kanjivg>
`;

async function fixture(): Promise<{ release: Release; report: ValidationReport }> {
  let report!: ValidationReport;
  const { release } = await buildRelease(fixtureIo(), {
    validate: validationHook({
      strokeSvgs: new Set(['日', '本']),
      previous: null,
      onReport: (r) => {
        report = r;
      },
    }),
  });
  return { release, report };
}

describe('publish', () => {
  it('refuses a release whose report has blocking failures', async () => {
    const { release, report } = await fixture();
    const bad = {
      ...report,
      dangling: [{ table: 'reading', key: 'x', field: 'kanjiLiteral', target: 'y' }],
    } as unknown as ValidationReport;
    expect(() => publish({ release, report: bad, kanjivgXml: XML })).toThrow(PublishRefusedError);
    expect(() => publish({ release, report, kanjivgXml: XML })).not.toThrow();
  });

  it('lists every file in the manifest with sha256 and size, and hashes the names', async () => {
    const { release, report } = await fixture();
    const { files, manifest } = publish({ release, report, kanjivgXml: XML });
    const byPath = new Map(files.map((f) => [f.path, f.bytes]));
    expect(manifest.files.length).toBe(files.length - 1);
    for (const f of manifest.files) {
      expect(byPath.get(f.path)!.length).toBe(f.size);
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(byPath.has('manifest.json')).toBe(true);
    const names = files.map((f) => f.path).filter((p) => /^(kanji|words|sentences)\//.test(p));
    for (const n of names) expect(n).toMatch(/\.[0-9a-f]{16}\.json$/);
  });

  it('exports one SVG per teachable kanji and lists the rest (AC 2)', async () => {
    const { release, report } = await fixture();
    const { files, manifest } = publish({ release, report, kanjivgXml: XML });
    const svgs = files.filter((f) => f.path.startsWith('strokes/'));
    expect(svgs.length).toBe(2);
    for (const s of svgs)
      expect(s.bytes.toString()).toContain('Creative Commons Attribution-Share Alike 3.0');
    expect(manifest.missingStrokeSvgs).toEqual(['生']);
  });

  it('writes a browser index of the school kanji, their files and the credits (W10-4)', async () => {
    const { release, report } = await fixture();
    const { files, manifest, webIndex } = publish({ release, report, kanjivgXml: XML });
    const paths = new Set(files.map((f) => f.path));
    const written = files.find((f) => f.path === manifest.index.web)!;
    expect(JSON.parse(written.bytes.toString())).toEqual(webIndex);
    const school = release.tables.kanji!.filter((k) => k.isJoyo).map((k) => k.literal);
    expect(Object.keys(webIndex.kanji)).toEqual(school);
    expect(webIndex.kanji['生']).toEqual({ detail: manifest.index.kanji['生'], strokes: null });
    const wanted = webFilePaths(webIndex);
    expect(wanted.filter((p) => !paths.has(p))).toEqual([]);
    expect(wanted).toHaveLength(3 + 2 + 1);
    expect(wanted.at(-1)).toBe('web-index.json');
    const names = webIndex.credits.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['JMdict', 'KANJIDIC2', 'KanjiVG']));
    expect(names).not.toContain('Tatoeba');
    expect(names.some((n) => n.startsWith('kizuna'))).toBe(false);
  });

  it('keeps the browser index of all 2,136 school kanji under 100 KB compressed (W10-4)', () => {
    // Hashes do not compress, so made-up ones cost as much as real ones.
    const hash = (text: string) => sha256Hex(Buffer.from(text)).slice(0, 16);
    const literals = Array.from({ length: 2136 }, (_, i) => String.fromCodePoint(0x4e00 + i * 9));
    const hex = (l: string) => l.codePointAt(0)!.toString(16);
    const index = buildWebIndex(
      '0.1.1',
      { kanji: literals.map((literal) => ({ literal, isJoyo: true, ...KANJIDIC })) },
      Object.fromEntries(literals.map((l) => [l, `kanji/${hex(l)}.${hash(l)}.json`])),
      (l) => `strokes/${hex(l)}.${hash(`s${l}`)}.svg`,
    );
    expect(Object.keys(index.kanji)).toHaveLength(2136);
    const size = gzipSync(jsonBytes(index)).length;
    expect(size).toBeGreaterThan(50_000);
    expect(size).toBeLessThan(100_000);
  });

  it('extracts bodies and keeps the attribution in the SVG', () => {
    expect([...kanjivgBodies(XML).keys()]).toEqual(['日', '本']);
    expect(strokeSvg('<g/>', 'v1')).toContain('kanjivg.tagaini.net');
  });

  it('generates attribution from row provenance with per-sentence links (AC 3)', async () => {
    const { release, report } = await fixture();
    const attr = buildAttribution(release.manifest.semver, release.tables);
    const tatoeba = attr.sources.find((s) => s.source === 'tatoeba')!;
    expect(tatoeba.license).toContain('CC BY 2.0 FR');
    expect(tatoeba.licenseUrl).toContain('creativecommons.org');
    expect(tatoeba.rows).toEqual({ sentence: 1 });
    const total = attr.sources.reduce((n, s) => n + s.totalRows, 0);
    expect(total).toBe(Object.values(release.tables).reduce((n, t) => n + t.length, 0));
    const { files } = publish({ release, report, kanjivgXml: XML });
    const chunk = files.find((f) => f.path.startsWith('sentences/'))!;
    expect(JSON.parse(chunk.bytes.toString()).sentences[0].attributionUrl).toBe(
      'https://tatoeba.org/en/sentences/show/10',
    );
  });

  it('rejects rows without provenance or an unknown source', () => {
    expect(() =>
      buildAttribution('1', { kanji: [{ source: '', sourceVersion: 'v', license: 'l' }] }),
    ).toThrow();
    expect(() =>
      buildAttribution('1', { kanji: [{ source: 'mystery', sourceVersion: 'v', license: 'l' }] }),
    ).toThrow(/mystery/);
  });

  it('keeps original content out of the dataset (AC 4)', async () => {
    const { release, report } = await fixture();
    expect(release.tables.item_keyword!.length).toBeGreaterThan(0);
    const ds = datasetTables(release.tables);
    expect(Object.keys(ds)).toEqual([...DATASET_TABLES]);
    expect(Object.keys(ds)).not.toContain('item_keyword');
    const own = { kanji: [{ source: 'kizuna-keywords', sourceVersion: 'v', license: 'l' }] };
    expect(datasetTables(own).kanji).toEqual([]);

    const { files } = publish({ release, report, kanjivgXml: XML });
    const tar = gunzipSync(files.find((f) => f.path.endsWith('.tar.gz'))!.bytes).toString('latin1');
    expect(tar).toContain('kizuna-dataset-0.1.0/LICENSE');
    expect(tar).toContain('kizuna-dataset-0.1.0/attribution.json');
    expect(tar).toContain('CC BY-SA 4.0');
    expect(tar).toContain('CC BY-SA 3.0');
    expect(tar).toContain('CC BY 2.0 FR');
    expect(tar).not.toContain('item_keyword');
    expect(tar).not.toContain('sun-day');
  });

  it('is byte-identical across publishes (AC 5)', async () => {
    const a = await fixture();
    const b = await fixture();
    const pa = publish({ ...a, kanjivgXml: XML }).files;
    const pb = publish({ ...b, kanjivgXml: XML }).files;
    expect(pa.map((f) => [f.path, f.bytes.toString('base64')])).toEqual(
      pb.map((f) => [f.path, f.bytes.toString('base64')]),
    );
  });

  it('writes a fixed tar: sorted, epoch mtime, root owner', () => {
    const entries = [
      { path: 'b', bytes: Buffer.from('2') },
      { path: 'a', bytes: Buffer.from('1') },
    ];
    const tar = tarBytes(entries);
    expect(tar.subarray(0, 1).toString()).toBe('a');
    expect(tar.subarray(136, 147).toString()).toBe('00000000000');
    expect(tarBytes([...entries].reverse()).equals(tar)).toBe(true);
    expect(tarGz(entries).equals(tarGz(entries))).toBe(true);
  });

  it('puts every release row in exactly one chunk (property)', async () => {
    const { release } = await fixture();
    const { files } = buildChunks(release.tables, () => null);
    const seen = new Map<string, number>();
    const count = (table: string, rows: readonly Row[]) => {
      for (const r of rows) {
        const key = `${table}:${JSON.stringify(r)}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
    };
    for (const f of files) {
      const doc = JSON.parse(f.bytes.toString());
      if (f.path.startsWith('kanji/')) {
        count('kanji', [doc.kanji]);
        count('reading', doc.readings);
        count('kanji_component', doc.components);
        count('relation', doc.relations);
        count('feature_tag', doc.tags);
        count('item_keyword', doc.keywords);
      } else if (f.path.startsWith('words/')) {
        count('word', doc.words);
        count('word_kanji', doc.wordKanji);
        count('relation', doc.relations);
        count('feature_tag', doc.tags);
        count('item_keyword', doc.keywords);
      } else if (f.path.startsWith('sentences/')) count('sentence', doc.sentences);
      else {
        count('radical', doc.radicals);
        count('component', doc.components);
        for (const [t, rows] of Object.entries(doc.unowned)) count(t, rows as Row[]);
      }
    }
    for (const spec of RELEASE_TABLES)
      for (const r of release.tables[spec.name] ?? [])
        expect(seen.get(`${spec.name}:${JSON.stringify(r)}`), spec.name).toBe(1);
    expect([...seen.values()].every((n) => n === 1)).toBe(true);
  });

  it('splits words and sentences in chunks of 1,000', () => {
    const word = (i: number) => ({
      entSeq: i,
      headword: 'a',
      kana: 'a',
      senses: [],
      isCommon: false,
      freqRank: null,
    });
    const sentence = (i: number) => ({ id: String(i) });
    const tables = {
      word: Array.from({ length: 2500 }, (_, i) => word(i + 1)),
      sentence: Array.from({ length: 1001 }, (_, i) => sentence(i + 1)),
    };
    const { index } = buildChunks(tables, () => null);
    expect(CHUNK_SIZE).toBe(1000);
    expect(index.words.map((w) => [w.first, w.last])).toEqual([
      [1, 1000],
      [1001, 2000],
      [2001, 2500],
    ]);
    expect(index.sentences.map((s) => [s.first, s.last])).toEqual([
      ['1', '1000'],
      ['1001', '1001'],
    ]);
  });

  it('chunks shuffled rows by ranges, each row once', () => {
    const word = (i: number) => ({
      entSeq: i,
      headword: 'a',
      kana: 'a',
      senses: [],
      isCommon: false,
      freqRank: null,
    });
    const ids = Array.from({ length: 1500 }, (_, i) => i + 1);
    const shuffled = [...ids].sort((a, b) => ((a * 7919) % 1511) - ((b * 7919) % 1511));
    const tables = {
      word: shuffled.map(word),
      sentence: shuffled.map((i) => ({ id: String(i) })),
    };
    const { files, index } = buildChunks(tables, () => null);
    expect(index.words.map((w) => [w.first, w.last])).toEqual([
      [1, 1000],
      [1001, 1500],
    ]);
    expect(index.sentences.map((s) => [s.first, s.last])).toEqual([
      ['1', '1000'],
      ['1001', '1500'],
    ]);
    const seen: number[] = [];
    for (const f of files.filter((x) => x.path.startsWith('words/')))
      for (const w of JSON.parse(f.bytes.toString()).words) seen.push(w.entSeq);
    expect(seen.sort((a, b) => a - b)).toEqual(ids);
  });

  it('matches the golden publish tree', async () => {
    const { release, report } = await fixture();
    const { files } = publish({ release, report, kanjivgXml: XML });
    const text = `${files
      .map((f) => `${f.path} ${f.bytes.length} ${require_sha(f.bytes)}`)
      .join('\n')}\n`;
    if (!existsSync(GOLDEN)) writeFileSync(GOLDEN, text);
    expect(text).toBe(readFileSync(GOLDEN, 'utf8'));
  });
});

import { createHash } from 'node:crypto';
function require_sha(b: Uint8Array): string {
  return createHash('sha256').update(b).digest('hex');
}
