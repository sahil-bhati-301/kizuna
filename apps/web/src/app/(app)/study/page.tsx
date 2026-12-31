import type { Metadata } from 'next';
import { StartSession } from '../../../features/session/start-session';

export const metadata: Metadata = { title: 'Study' };

export default function StudyPage() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold">Study</h1>
        <p className="text-muted-foreground">
          First what is due for review, then new kanji, within your daily goal.
        </p>
      </div>
      <StartSession />
    </div>
  );
}
