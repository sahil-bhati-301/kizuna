import { z } from 'zod';

// What the browser reads from the published files (W10-4). The pipeline writes them
// (apps/pipeline/src/publish: web-index.ts, chunks.ts, svg.ts); fields not named here are dropped.

const creditSchema = z.object({
  name: z.string(),
  license: z.string(),
  licenseUrl: z.string().nullable(),
  url: z.string().nullable(),
  attribution: z.string(),
});
/** A licence notice; show it wherever the data is shown. */
export type ContentCredit = z.infer<typeof creditSchema>;

const filePath = z.string().regex(/^[a-z]+\/[0-9a-f]+\.[0-9a-f]{16}\.(json|svg)$/);
export const webIndexSchema = z.object({
  format: z.literal(1),
  semver: z.string(),
  kanji: z.record(z.string(), z.object({ detail: filePath, strokes: filePath.nullable() })),
  credits: z.array(creditSchema).min(1),
});
export type WebIndex = z.infer<typeof webIndexSchema>;
export type WebIndexEntry = WebIndex['kanji'][string];

export const kanjiFileSchema = z.object({
  kanji: z.object({
    literal: z.string(),
    grade: z.number().nullable(),
    radicalNumber: z.number(),
    meanings: z.array(z.object({ lang: z.string(), text: z.string() })),
  }),
  readings: z.array(
    z.object({
      kind: z.enum(['on', 'kun', 'nanori']),
      kana: z.string(),
      okurigana: z.string().nullable(),
      isCore: z.boolean(),
      isPrimaryOfKind: z.boolean(),
    }),
  ),
  /** The parts, from the whole kanji down (`depth` 1 first within its branch, in `ord` order). */
  components: z.array(
    z.object({
      componentSlug: z.string(),
      position: z.string().nullable(),
      depth: z.number(),
      ord: z.number(),
    }),
  ),
  keywords: z.array(z.object({ keyword: z.string() })),
  exampleWords: z.array(
    z.object({
      entSeq: z.number(),
      headword: z.string(),
      kana: z.string(),
      gloss: z.string().nullable(),
    }),
  ),
});
export type KanjiFile = z.infer<typeof kanjiFileSchema>;

/** KanjiVG draws every kanji in a square of this size. */
export const STROKE_VIEW_BOX = '0 0 109 109';

const PATH_DATA = /^[MmCcSs0-9,.\s-]+$/;

/**
 * The strokes of a KanjiVG file in writing order, each as the `d` of an SVG path. Only these are
 * taken from the file, so nothing else in it can reach the page. Null when the file is broken.
 */
export function parseStrokes(svg: string): string[] | null {
  const strokes = [...svg.matchAll(/<path\b[^>]*?\sd="([^"]*)"/g)].map((m) => m[1]!);
  const whole = svg.trimEnd().endsWith('</svg>');
  return whole && strokes.length > 0 && strokes.every((d) => PATH_DATA.test(d)) ? strokes : null;
}
