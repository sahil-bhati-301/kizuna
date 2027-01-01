'use client';

import { STROKE_VIEW_BOX, useKanjiDetail } from '../../../../shared/content';

export function KanjiDetailCheck({ kanji }: { kanji: string }) {
  const { detail, loading, credits } = useKanjiDetail(kanji);
  if (loading) return <p role="status">Loading…</p>;
  if (!detail) return <p role="status">No details</p>;
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-6">
      <h1>
        <span lang="ja">{detail.kanji.literal}</span> {detail.keywords[0]?.keyword}
      </h1>
      <svg viewBox={STROKE_VIEW_BOX} className="size-40" role="img" aria-label="Strokes">
        {detail.strokes?.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth={3} />
        ))}
      </svg>
      <p>{detail.strokes?.length ?? 0} strokes</p>
      <p lang="ja">{detail.components.map((c) => c.componentSlug).join(' ')}</p>
      <ul>
        {credits.map((c) => (
          <li key={c.name}>
            {c.attribution} {c.license}
          </li>
        ))}
      </ul>
    </main>
  );
}
