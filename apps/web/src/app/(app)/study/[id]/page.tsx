import type { Metadata } from 'next';
import { SessionView } from '../../../../features/session/session-view';

export const metadata: Metadata = { title: 'Study' };

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SessionView key={id} id={id} />;
}
