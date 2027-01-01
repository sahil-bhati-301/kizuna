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

export interface StrokeDrawing {
  /** The strokes in writing order, each as the `d` of an SVG path. */
  readonly strokes: readonly string[];
  /**
   * KanjiVG's groups: which strokes (from 0) belong to each. A nameless part's slug is such an ID. A
   * part drawn in pieces (`kvg:part`) has all its strokes under the ID of the first piece.
   */
  readonly groups: ReadonlyMap<string, readonly number[]>;
}

/**
 * The drawing in a KanjiVG file. Only path data and the group IDs are taken from it, so nothing
 * else in the file can reach the page. Null when the file is broken.
 */
export function parseStrokes(svg: string): StrokeDrawing | null {
  const strokes: string[] = [];
  const groups = new Map<string, number[]>();
  /** The groups around the current place, each with the first piece of its part, if it is a later one. */
  const open: number[][][] = [];
  /** Parts drawn in pieces, as the pipeline joins them (domain/kanjivg/parse.ts). */
  const split: { readonly key: string; readonly strokes: number[]; last: number }[] = [];
  for (const [tag] of svg.matchAll(/<g\b[^>]*>|<\/g>|<path\b[^>]*>/g)) {
    if (tag === '</g>') open.pop();
    else if (tag.startsWith('<path')) {
      const d = /\sd="([^"]*)"/.exec(tag)?.[1];
      if (d === undefined || !PATH_DATA.test(d)) return null;
      for (const group of new Set(open.flat())) group.push(strokes.length);
      strokes.push(d);
    } else {
      const group: number[] = [];
      const attribute = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
      const id = attribute('id');
      if (id !== undefined) groups.set(id, group);
      const filled = [group];
      const element = attribute('kvg:element');
      const part = Number(attribute('kvg:part'));
      if (element !== undefined && part >= 1) {
        const key = JSON.stringify([element, attribute('kvg:number')]);
        const earlier = split.findLast((s) => s.key === key && s.last === part - 1);
        if (part === 1) split.push({ key, strokes: group, last: 1 });
        else if (earlier) {
          earlier.last = part;
          filled.push(earlier.strokes);
        }
      }
      if (!tag.endsWith('/>')) open.push(filled);
    }
  }
  const whole = svg.trimEnd().endsWith('</svg>');
  return whole && strokes.length > 0 ? { strokes, groups } : null;
}
