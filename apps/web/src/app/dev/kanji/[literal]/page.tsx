import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { KanjiDetailCheck } from './kanji-detail-check';

export const metadata: Metadata = { title: 'Kanji details' };

/** Development only (W10-4): what `useKanjiDetail` gives for a kanji, e.g. /dev/kanji/休. */
export default async function DevKanjiPage({ params }: { params: Promise<{ literal: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { literal } = await params;
  return <KanjiDetailCheck kanji={decodeURIComponent(literal)} />;
}
