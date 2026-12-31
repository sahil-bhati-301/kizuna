/**
 * Lines of the pinned `.bz2` files (W02-4). Decompressed in JavaScript, because Node has no bzip2
 * and Windows has no `bzip2` command.
 */
import { createReadStream } from 'node:fs';
import { PassThrough, pipeline } from 'node:stream';
import unbzip2 from 'unbzip2-stream';

const BLOCK = 512;

/** The file contents of a tar archive, one after the other (like `tar -xO`). */
async function* untar(chunks: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  const all: Buffer[] = [];
  for await (const c of chunks) all.push(c);
  const tar = Buffer.concat(all);
  let at = 0;
  if (tar.length < BLOCK) throw new Error('not a tar archive');
  // A zero byte where the name should start marks the end of the archive.
  while (at + BLOCK <= tar.length && tar[at] !== 0) {
    const field = (start: number, length: number) =>
      tar.toString('latin1', at + start, at + start + length);
    const size = parseInt(field(124, 12), 8);
    if (field(257, 5) !== 'ustar' || Number.isNaN(size)) throw new Error('not a tar archive');
    const type = field(156, 1);
    const start = at + BLOCK;
    if (start + size > tar.length) throw new Error('tar archive ended early');
    if (type === '0' || type === '\0') yield tar.subarray(start, start + size);
    at = start + Math.ceil(size / BLOCK) * BLOCK;
  }
}

/** Decompressed lines of a `.bz2` file, or of the files in a `.tar.bz2` when `tar` is true. */
export async function* bzLines(path: string, tar = false): AsyncGenerator<string> {
  const out = new PassThrough();
  // `pipeline` destroys `out` with any read or decompression error, which ends the loop below.
  pipeline(createReadStream(path), unbzip2(), out, () => {});
  const decoder = new TextDecoder();
  let rest = '';
  try {
    for await (const chunk of tar ? untar(out) : (out as AsyncIterable<Buffer>)) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
      rest = lines.pop()!;
      for (const line of lines) yield line.endsWith('\r') ? line.slice(0, -1) : line;
    }
  } catch (e) {
    throw new Error(`cannot read ${path}: ${e instanceof Error ? e.message : String(e)}`, {
      cause: e,
    });
  }
  rest += decoder.decode();
  if (rest !== '') yield rest;
}
