/**
 * Deterministic tar.gz writer (W03-7 AC 4, 5): ustar headers with fixed mtime, owner and mode,
 * entries in code point order, fixed gzip settings. The same entries always give the same bytes.
 */
import { gzipSync } from 'node:zlib';

export interface TarEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
}

const BLOCK = 512;

function field(header: Buffer, offset: number, length: number, text: string): void {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > length) throw new Error(`tar field too long: ${text}`);
  bytes.copy(header, offset);
}

const octal = (value: number, width: number): string => value.toString(8).padStart(width, '0');

function header(path: string, size: number): Buffer {
  const h = Buffer.alloc(BLOCK);
  field(h, 0, 100, path);
  field(h, 100, 8, `${octal(0o644, 7)}\0`);
  field(h, 108, 8, `${octal(0, 7)}\0`); // uid
  field(h, 116, 8, `${octal(0, 7)}\0`); // gid
  field(h, 124, 12, `${octal(size, 11)}\0`);
  field(h, 136, 12, `${octal(0, 11)}\0`); // mtime: the epoch
  h.fill(0x20, 148, 156); // the checksum counts itself as spaces
  field(h, 156, 1, '0');
  field(h, 257, 6, 'ustar\0');
  field(h, 263, 2, '00');
  let sum = 0;
  for (const byte of h) sum += byte;
  field(h, 148, 8, `${octal(sum, 6)}\0 `);
  return h;
}

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The tar archive: entries sorted by path, then two zero blocks. */
export function tarBytes(entries: readonly TarEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const e of [...entries].sort((a, b) => compareCodePoints(a.path, b.path))) {
    parts.push(header(e.path, e.bytes.length), Buffer.from(e.bytes));
    const pad = (BLOCK - (e.bytes.length % BLOCK)) % BLOCK;
    if (pad > 0) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts);
}

/** zlib writes no timestamp or file name, so level 9 gives the same bytes every time. */
export function tarGz(entries: readonly TarEntry[]): Buffer {
  return gzipSync(tarBytes(entries), { level: 9 });
}
