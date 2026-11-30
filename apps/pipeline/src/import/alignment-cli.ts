/** Full-file run: `pnpm --filter @kizuna/pipeline alignment:run` prints counts and the time taken. */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLock, parseUploaded } from '../sources/index.ts';
import type { SourceEntry } from '../sources/index.ts';
import { importAlignmentFiles } from './alignment.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const lockText = await readFile(join(root, 'content/sources.lock.yaml'), 'utf8');
const sources = parseLock(lockText).sources;
const furigana = parseUploaded(lockText).find((s) => s.id === 'jmdict-furigana');
if (!furigana) throw new Error('jmdict-furigana is not pinned under uploaded: in the lock');
const pin = (id: string): SourceEntry => {
  const found = sources.find((s) => s.id === id);
  if (!found) throw new Error(`${id} is not pinned in content/sources.lock.yaml`);
  return found;
};
const prov = (s: SourceEntry) => ({ source: s.id, sourceVersion: s.version, license: s.license });
const file = (s: SourceEntry) => join(root, 'content/sources', s.file);
const jmdict = pin('jmdict');
const kanjidic = pin('kanjidic2');

const started = performance.now();
const { rows, report: r } = await importAlignmentFiles(
  {
    jmdictGz: file(jmdict),
    kanjidicGz: file(kanjidic),
    joyoTsv: join(root, 'content/joyo/joyo.tsv'),
    furiganaGz: file(furigana),
  },
  {
    jmdict: prov(jmdict),
    kanjidic: prov(kanjidic),
    furigana: prov(furigana),
    jmdictVersions: { furigana: furigana.jmdict_version, ours: jmdict.version },
  },
);
const seconds = ((performance.now() - started) / 1000).toFixed(1);
const reasons = new Map<string, number>();
for (const i of r.irregular) reasons.set(i.reason, (reasons.get(i.reason) ?? 0) + 1);
const list = (entries: Iterable<[string, number]>) =>
  [...entries].map(([k, v]) => `${k} ${v}`).join(', ');
console.log(
  `alignment: rows ${rows.length}, words ${new Set(rows.map((x) => x.wordEntSeq)).size}, ` +
    `${seconds} s\n  phenomena: ${list(Object.entries(r.phenomena))}\n` +
    `  irregular words by reason: ${list([...reasons].sort())}\n` +
    `  version skew ${r.versionSkew.length}, missing kanji ${r.missingKanji.length}, ` +
    `tie-breaks ${r.tieBreaks}\n  JMdict: furigana "${r.jmdictVersions.furigana}", ` +
    `ours "${r.jmdictVersions.ours}"`,
);
