/** `pnpm --filter @kizuna/pipeline review:apply`: accepted decisions become content/overrides/review.yaml. */
import { readFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReadStream } from 'node:fs';
import { gunzipSync, createGunzip } from 'node:zlib';
import { parseBundled, parseLock } from '../sources/index.ts';
import { buildReview } from './build.ts';
import { writeReviewOverrides } from './overrides-files.ts';
import { readZipEntry } from './zip.ts';

const content = join(dirname(fileURLToPath(import.meta.url)), '../../../../content');
const lockText = await readFile(join(content, 'sources.lock.yaml'), 'utf8');
const pins = [...parseLock(lockText).sources, ...parseBundled(lockText)];
const file = (id: string): string => {
  const pin = pins.find((s) => s.id === id);
  if (!pin) throw new Error(`${id} is not pinned in content/sources.lock.yaml`);
  return join(content, 'sources', pin.file);
};
const gz = (path: string) => {
  const stream = createReadStream(path).pipe(createGunzip());
  stream.setEncoding('utf8');
  return stream as AsyncIterable<string>;
};

const decisions = await readFile(join(content, 'review/decisions.yaml'), 'utf8').catch(() => '');
const unihan = file('unihan');
// Decisions are left out here: the full queue holds the suggestion of every decided item.
const { queue } = await buildReview({
  kanjidic: gz(file('kanjidic2')),
  joyo: await readFile(join(content, 'joyo/joyo.tsv'), 'utf8'),
  kradfile: gunzipSync(await readFile(file('kradfile'))),
  kanjivg: gz(file('kanjivg')),
  unihan: unihan.endsWith('.zip')
    ? readZipEntry(await readFile(unihan), 'Unihan_IRGSources.txt').toString('utf8')
    : await readFile(unihan, 'utf8'),
  decisions: '',
});
await mkdir(join(content, 'overrides'), { recursive: true });
const r = await writeReviewOverrides(join(content, 'overrides'), decisions, queue.items);
console.log(`review.yaml: ${r.count} overrides, ${r.written ? 'written' : 'unchanged'}`);
for (const s of r.skipped) console.log(`skipped ${s}`);
if (r.skipped.length > 0) process.exitCode = 1;
