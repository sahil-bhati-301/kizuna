import { Alert, Button, Card, CardContent } from '@kizuna/ui';
import Link from 'next/link';
import {
  ApiStatusError,
  useCompletedSession,
  type SessionSummary,
  type StudySession,
} from '../../shared/api';
import { useEffect } from 'react';
import { useFocusOnMount } from './use-focus-on-mount';
import { whenBack } from './when-back';

/** Finishes the session once every answer is saved, then shows what was done. */
export function Summary({
  session,
  allSaved,
  failing,
  onRetry,
  onCompleted,
}: {
  session: StudySession;
  allSaved: boolean;
  /** Saving failed and is tried again. */
  failing: boolean;
  onRetry: () => void;
  onCompleted: () => void;
}) {
  const completed = useCompletedSession(session.id, allSaved);
  const isCompleted = completed.data !== undefined;
  useEffect(() => {
    if (isCompleted) onCompleted();
  }, [isCompleted, onCompleted]);
  if (completed.data) return <Done session={session} summary={completed.data} />;
  if (completed.error) {
    const expired =
      completed.error instanceof ApiStatusError && [404, 409].includes(completed.error.status);
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert tone="error">
          {expired
            ? 'This session is more than a week old, so it can no longer be finished. The answers you gave are saved.'
            : 'We could not load your summary. Your answers are saved.'}
        </Alert>
        {expired ? (
          <HomeLink />
        ) : (
          <Button onClick={() => void completed.refetch()}>Try again</Button>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-3">
      <p role="status">{allSaved ? 'Making your summary…' : 'Saving your last answers…'}</p>
      {failing ? (
        <Button variant="outline" onClick={onRetry}>
          Try now
        </Button>
      ) : null}
    </div>
  );
}

const HomeLink = () => (
  <Button asChild size="lg">
    <Link href="/home">Back to Home</Link>
  </Button>
);

function Done({ session, summary }: { session: StudySession; summary: SessionSummary }) {
  const heading = useFocusOnMount<HTMLHeadingElement>();
  const now = new Date();
  // A word's ID is a number: show its text from the plan.
  const textOf = ({ itemType, itemId }: SessionSummary['items'][number]) =>
    session.items.find((i) => i.itemType === itemType && i.itemId === itemId)?.exercises[0]?.spec
      .prompt.text ?? itemId;
  const facts = [
    ['Answers', String(summary.answers)],
    ['Right first time', `${summary.firstTryCorrect} of ${summary.exercisesAnswered}`],
    ['New kanji started', String(summary.kanjiStarted)],
    ['New words started', String(summary.wordsStarted)],
    ...(summary.kanjiSkipped > 0
      ? [['Kanji you already knew', String(summary.kanjiSkipped)] as const]
      : []),
  ] as const;
  const back = summary.items.flatMap((item) =>
    item.reviewAt === null ? [] : [{ ...item, reviewAt: item.reviewAt }],
  );
  return (
    <Card>
      <CardContent className="flex flex-col gap-6 p-6">
        <div className="text-center">
          <h1 ref={heading} tabIndex={-1} className="text-3xl font-bold outline-none">
            Done for today
          </h1>
          <p className="text-muted-foreground">Good work.</p>
        </div>
        <dl className="grid gap-3 sm:grid-cols-2">
          {facts.map(([label, value]) => (
            <div key={label} className="rounded-md bg-muted p-4 text-center">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="text-2xl font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
        {back.length > 0 ? (
          <section>
            <h2 className="mb-2 text-sm font-medium text-muted-foreground">
              When each one comes back
            </h2>
            <ul className="divide-y divide-border">
              {back.map((item) => (
                <li
                  key={`${item.itemType}-${item.itemId}-${item.facet}`}
                  className="flex items-baseline justify-between gap-4 py-2"
                >
                  <span>
                    <span lang="ja" className="text-xl">
                      {textOf(item)}
                    </span>
                    {item.itemType === 'word' ? (
                      <span className="ml-2 text-sm text-muted-foreground">
                        {item.facet === 'context' ? 'reading' : 'meaning'}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-right text-sm">
                    {whenBack(new Date(item.reviewAt), now)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <HomeLink />
      </CardContent>
    </Card>
  );
}
