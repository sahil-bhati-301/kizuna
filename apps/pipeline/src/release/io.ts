/** File-backed `ReleaseIo` for the full build (W03-5): reads the pinned sources under content/. */
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createGunzip, gunzipSync } from 'node:zlib';
import { parseUploaded } from '../sources/index.ts';
import { loadOverrides } from '../review/overrides-files.ts';
import { importAlignment } from '../import/alignment.ts';
import { importJmdictFile } from '../import/jmdict.ts';
import { importKanjidic, importKradfile } from '../import/index.ts';
import { importKanjivgFile } from '../import/kanjivg.ts';
import { importTatoebaFiles } from '../import/tatoeba.ts';
import { parseVisualCurated } from '../import/relations.ts';
import { provenanceFor } from '../import/provenance.ts';
import type { ReleaseIo } from './build.ts';
import { allPins, checkSources, pinPath } from './sources-check.ts';

async function* gzText(path: string): AsyncGenerator<string> {
  const stream = createReadStream(path).pipe(createGunzip());
  stream.setEncoding('utf8');
  yield* stream as AsyncIterable<string>;
}

export async function fileIo(contentDir: string): Promise<ReleaseIo> {
  const lockText = await readFile(join(contentDir, 'sources.lock.yaml'), 'utf8');
  const pins = allPins(lockText);
  const pin = (id: string) => {
    const e = pins.find((s) => s.id === id);
    if (!e) throw new Error(`${id} is not pinned in content/sources.lock.yaml`);
    return e;
  };
  const file = (id: string) => pinPath(contentDir, pin(id));
  const prov = (id: string) => provenanceFor(pins, id);
  return {
    checkSources: () => checkSources(contentDir, lockText),
    kanjidic: async () =>
      importKanjidic({
        kanjidic: gzText(file('kanjidic2')),
        joyo: await readFile(file('joyo'), 'utf8'),
        provenance: prov('kanjidic2'),
      }),
    kradfile: async () =>
      importKradfile(gunzipSync(await readFile(file('kradfile'))), prov('kradfile')),
    kanjivg: () => importKanjivgFile(file('kanjivg'), prov('kanjivg')),
    jmdict: () => importJmdictFile(file('jmdict'), prov('jmdict')),
    tatoeba: (words) =>
      importTatoebaFiles(
        {
          japanese: file('tatoeba-jpn-sentences'),
          links: file('tatoeba-jpn-eng-links'),
          english: file('tatoeba-eng-sentences'),
          indices: file('tatoeba-jpn-indices'),
        },
        words,
        { ...prov('tatoeba-jpn-sentences'), source: 'tatoeba' },
      ),
    alignment: async ({ words, kanji, readings }) => {
      const furigana = parseUploaded(lockText).find((s) => s.id === 'jmdict-furigana');
      if (!furigana) throw new Error('jmdict-furigana is not pinned under uploaded: in the lock');
      return importAlignment({
        words,
        kanji,
        readings,
        furigana: gunzipSync(await readFile(file('jmdict-furigana'))).toString('utf8'),
        provenance: prov('jmdict-furigana'),
        jmdictVersions: { furigana: furigana.jmdict_version, ours: pin('jmdict').version },
      });
    },
    curatedVisual: async () =>
      parseVisualCurated(await readFile(join(contentDir, 'relations/visual-curated.yaml'), 'utf8')),
    keywordDrafts: () =>
      readFile(join(contentDir, 'authoring/keywords.draft.yaml'), 'utf8').catch(() => null),
    overrides: () => loadOverrides(join(contentDir, 'overrides')),
  };
}
