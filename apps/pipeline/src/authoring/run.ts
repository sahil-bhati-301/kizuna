/** File I/O for the authoring commands (W03-6): reads the pinned sources and the content/authoring files. */
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGunzip, gunzipSync } from 'node:zlib';
import { importJmdict, importKanjidic, importKradfile } from '../import/index.ts';
import { parseBundled, parseLock } from '../sources/index.ts';
import { checkDrafts } from './check.ts';
import type { KanjiContext } from './check.ts';
import { parseDrafts } from './drafts.ts';
import { buildPackets, parsePacket, renderPacket } from './packets.ts';
import type { PacketKanji } from './packets.ts';
import { renderSheet } from './sheet.ts';

const content = join(dirname(fileURLToPath(import.meta.url)), '../../../../content');
export const authoringDir = join(content, 'authoring');
export const packetsDir = join(authoringDir, 'packets');
export const draftFile = join(authoringDir, 'keywords.draft.yaml');
export const sheetFile = join(authoringDir, 'keyword-review.csv');

const gz = (path: string) => {
  const stream = createReadStream(path).pipe(createGunzip());
  stream.setEncoding('utf8');
  return stream as AsyncIterable<string>;
};

const readOptional = (path: string): Promise<string> => readFile(path, 'utf8').catch(() => '');

/** Writes `packets/NNN.yaml` for every Jōyō kanji; returns the file names. */
export async function runPackets(): Promise<string[]> {
  const lockText = await readFile(join(content, 'sources.lock.yaml'), 'utf8');
  const pins = [...parseLock(lockText).sources, ...parseBundled(lockText)];
  const pin = (id: string) => {
    const p = pins.find((s) => s.id === id);
    if (!p) throw new Error(`${id} is not pinned in content/sources.lock.yaml`);
    return p;
  };
  const provenance = (id: string) => {
    const p = pin(id);
    return { source: p.id, sourceVersion: p.version, license: p.license };
  };
  const file = (id: string) => join(content, 'sources', pin(id).file);

  const kd = await importKanjidic({
    kanjidic: gz(file('kanjidic2')),
    joyo: await readFile(join(content, 'joyo/joyo.tsv'), 'utf8'),
    provenance: provenance('kanjidic2'),
  });
  const krad = importKradfile(gunzipSync(await readFile(file('kradfile'))), provenance('kradfile'));
  const jm = await importJmdict(gz(file('jmdict')), provenance('jmdict'));
  const drafts = parseDrafts(await readOptional(draftFile));

  const packets = buildPackets({
    kanji: kd.kanji.map((k) => ({
      literal: k.literal,
      freqRank: k.freqRank,
      isJoyo: k.isJoyo,
      meanings: k.meanings.filter((m) => m.lang === 'en').map((m) => m.text),
    })),
    components: new Map(krad.kanji.map((k) => [k.literal, k.components.map((c) => c.component)])),
    keywords: new Map(drafts.map((d) => [d.kanji, d.keyword])),
    words: jm.words.map((w) => ({
      entSeq: w.entSeq,
      headword: w.headword,
      reading: w.kana,
      gloss: w.senses
        .flatMap((s) => s.glosses)
        .filter((g) => g.lang === 'eng' || g.lang === 'en')
        .slice(0, 2)
        .map((g) => g.text)
        .join('; '),
      isCommon: w.isCommon,
      freqRank: w.freqRank,
    })),
  });
  await mkdir(packetsDir, { recursive: true });
  const names: string[] = [];
  for (const p of packets) {
    await writeFile(join(packetsDir, `${p.id}.yaml`), renderPacket(p));
    names.push(`${p.id}.yaml`);
  }
  return names;
}

async function readPacketKanji(): Promise<Map<string, PacketKanji>> {
  const names = (await readdir(packetsDir).catch(() => [])).filter((n) => /^\d{3}\.yaml$/.test(n));
  const out = new Map<string, PacketKanji>();
  for (const n of names.sort())
    for (const k of parsePacket(await readFile(join(packetsDir, n), 'utf8')).kanji)
      out.set(k.literal, k);
  return out;
}

/** Checks the draft file; returns one line per flagged draft. */
export async function runCheck(): Promise<{ checked: number; lines: string[] }> {
  const entries = parseDrafts(await readOptional(draftFile));
  const kanji = await readPacketKanji();
  const context = new Map<string, KanjiContext>();
  for (const [literal, k] of kanji)
    context.set(literal, { meanings: k.meanings, components: k.components.map((c) => c.char) });
  const lines = checkDrafts(entries, context)
    .filter((r) => r.flags.length > 0)
    .map(
      (r) =>
        `${r.kanji} ${entries.find((e) => e.kanji === r.kanji)?.keyword}: ${r.flags.join(' ')}`,
    );
  return { checked: entries.length, lines };
}

/** Writes the review sheet for one batch; returns the number of rows. */
export async function runSheet(batch: number): Promise<number> {
  const entries = parseDrafts(await readOptional(draftFile));
  const csv = renderSheet(entries, await readPacketKanji(), batch);
  await mkdir(authoringDir, { recursive: true });
  await writeFile(sheetFile, csv);
  return csv.split('\n').length - 2;
}
