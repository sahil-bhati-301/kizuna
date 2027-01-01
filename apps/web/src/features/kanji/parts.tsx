'use client';

import { STROKE_VIEW_BOX, useKanjiNames, type KanjiDetail } from '../../shared/content';

type Part =
  | { readonly kind: 'character'; readonly character: string }
  /** No character exists for it: these strokes of the kanji. */
  | { readonly kind: 'drawing'; readonly strokes: readonly number[] };

/**
 * The direct parts of a kanji, in writing order. None at all when one of them can be shown neither
 * as a character nor as a drawing, because the rest alone would mislead.
 */
export function directParts({
  kanji,
  components,
  strokes,
  strokeGroups,
}: Pick<KanjiDetail, 'kanji' | 'components' | 'strokes' | 'strokeGroups'>): Part[] {
  const direct = components
    // KanjiVG names a few kanji, such as 王, as their own part.
    .filter((c) => c.depth === 1 && c.componentSlug !== kanji.literal)
    .sort((a, b) => a.ord - b.ord);
  const parts = direct.flatMap(({ componentSlug }): Part[] => {
    if ([...componentSlug].length === 1) return [{ kind: 'character', character: componentSlug }];
    const own = strokeGroups.get(componentSlug);
    return strokes && own?.length ? [{ kind: 'drawing', strokes: own }] : [];
  });
  return parts.length === direct.length ? parts : [];
}

/** What a kanji is built from. A part has a name only when it is a school kanji (W10-3 Q1 a). */
export function KanjiParts({ detail }: { detail: KanjiDetail }) {
  const parts = directParts(detail);
  const names = useKanjiNames(parts.flatMap((p) => (p.kind === 'character' ? [p.character] : [])));
  if (parts.length === 0) return null;
  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-muted-foreground">Parts</h2>
      <ul className="flex flex-wrap gap-2">
        {parts.map((part, i) => (
          <li
            key={i}
            className="flex min-w-16 flex-col items-center rounded-md border border-border px-3 py-1.5"
          >
            {part.kind === 'character' ? (
              <>
                <span lang="ja" className="text-3xl leading-tight">
                  {part.character}
                </span>
                {/* The line is there from the start: a name that comes late moves nothing. */}
                <span className="min-h-5 text-sm">{names.get(part.character)}</span>
              </>
            ) : (
              <PartDrawing strokes={detail.strokes!} own={part.strokes} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The whole kanji, pale, with the strokes of one part in full colour. */
function PartDrawing({ strokes, own }: { strokes: readonly string[]; own: readonly number[] }) {
  const inPart = new Set(own);
  return (
    <svg
      viewBox={STROKE_VIEW_BOX}
      role="img"
      aria-label="A part with no character of its own"
      className="size-14"
      fill="none"
      stroke="currentColor"
      strokeWidth={5}
      strokeLinecap="round"
    >
      {[false, true].map((isOwn) =>
        strokes.map((d, i) =>
          inPart.has(i) === isOwn ? (
            <path key={i} d={d} className={isOwn ? undefined : 'text-border'} />
          ) : null,
        ),
      )}
    </svg>
  );
}
