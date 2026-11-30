/**
 * JmdictFurigana text format (W02-3; pipeline.md §3.4): one `text|reading|furigana` line per
 * JMdict form pair. `furigana` lists segments separated by `;`, each `i:kana` (one character) or
 * `i-j:kana` (a span, inclusive). Indices are code-point positions in `text`; kana-only parts of
 * the text have no segment. The release file starts with a UTF-8 BOM, which is stripped.
 * Pure: no I/O.
 */

export interface FuriganaSegment {
  /** Code-point index of the first character covered. */
  readonly start: number;
  /** Code-point index of the last character covered (inclusive). */
  readonly end: number;
  readonly kana: string;
}

export interface FuriganaEntry {
  readonly text: string;
  readonly reading: string;
  readonly segments: readonly FuriganaSegment[];
}

export class FuriganaDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FuriganaDataError';
  }
}

const SEGMENT = /^(\d+)(?:-(\d+))?:(.+)$/su;

function parseSegment(raw: string, line: string): FuriganaSegment {
  const m = SEGMENT.exec(raw);
  if (!m) throw new FuriganaDataError(`Bad furigana segment "${raw}" in "${line}"`);
  const start = Number(m[1]);
  const end = m[2] === undefined ? start : Number(m[2]);
  if (end < start) throw new FuriganaDataError(`Segment ends before it starts in "${line}"`);
  return { start, end, kana: m[3] as string };
}

/** Parses one `text|reading|furigana` line. Throws FuriganaDataError on a malformed line. */
export function parseFuriganaLine(line: string): FuriganaEntry {
  const parts = line.split('|');
  if (parts.length !== 3 || parts[0] === '' || parts[1] === '') {
    throw new FuriganaDataError(`Expected text|reading|furigana, got "${line}"`);
  }
  const [text, reading, furigana] = parts as [string, string, string];
  const segments = furigana === '' ? [] : furigana.split(';').map((s) => parseSegment(s, line));
  const length = Array.from(text).length;
  for (const s of segments) {
    if (s.end >= length) throw new FuriganaDataError(`Segment past the end of "${line}"`);
  }
  return { text, reading, segments };
}

/** Parses the whole file: strips the BOM, skips blank lines, keeps file order. */
export function parseJmdictFurigana(fileText: string): FuriganaEntry[] {
  const body = fileText.startsWith('﻿') ? fileText.slice(1) : fileText;
  const entries: FuriganaEntry[] = [];
  for (const raw of body.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.trim() === '') continue;
    entries.push(parseFuriganaLine(line));
  }
  return entries;
}
