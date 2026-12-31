/** Fixtures: `lines.tsv.bz2` is two bzip2 streams joined; `lines.tar.bz2` holds the same two files. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bzLines } from './index.ts';

const at = (name: string) =>
  fileURLToPath(new URL(`../../test/fixtures/bz-lines/${name}`, import.meta.url));
const read = async (path: string, tar = false) => {
  const lines: string[] = [];
  for await (const line of bzLines(path, tar)) lines.push(line);
  return lines;
};
const LINES = ['1\tjpn\tテキスト', '2\tjpn\t台所', '3\tjpn\t最後'];

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'bz-lines-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('bzLines', () => {
  it('reads every stream of a .bz2 file, with either line ending', async () => {
    expect(await read(at('lines.tsv.bz2'))).toEqual(LINES);
  });

  it('reads the files inside a .tar.bz2', async () => {
    expect(await read(at('lines.tar.bz2'), true)).toEqual(LINES);
  });

  it('fails, naming the file, when it is missing, cut short, damaged or not a tar', async () => {
    const good = readFileSync(at('lines.tsv.bz2'));
    const cut = join(dir, 'cut.bz2');
    writeFileSync(cut, good.subarray(0, 40));
    const damaged = join(dir, 'damaged.bz2');
    const bytes = Buffer.from(good);
    bytes[45] = bytes[45]! ^ 0xff;
    writeFileSync(damaged, bytes);
    await expect(read(join(dir, 'missing.bz2'))).rejects.toThrow('missing.bz2');
    await expect(read(cut)).rejects.toThrow('cut.bz2');
    await expect(read(damaged)).rejects.toThrow('damaged.bz2');
    await expect(read(at('lines.tsv.bz2'), true)).rejects.toThrow('not a tar archive');
  });
});
