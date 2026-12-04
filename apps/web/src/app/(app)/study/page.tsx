import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Study' };

export default function StudyPage() {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-3xl font-bold">Study</h1>
      <p className="text-muted-foreground">Placeholder.</p>
    </div>
  );
}
