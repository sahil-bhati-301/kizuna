'use client';

import { Alert, Button } from '@kizuna/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useStartSession } from '../../shared/api';
import { useAnswers } from './answers-provider';
import { SaveNotice } from './save-notice';
import { whenBack } from './when-back';

/**
 * Plans a session and opens it, or says when there is something to study again. A session that was
 * left unfinished on this device is offered first (W11-3).
 */
export function StartSession() {
  const router = useRouter();
  const { outbox } = useAnswers();
  // The plan looks at what the server knows, so it should know every answer first.
  const start = useStartSession(outbox.flush);
  const unfinished = useUnfinishedSession();
  const nothing = start.data && !start.data.session;
  const next = start.data?.nextReviewAt;
  // Stays busy while the session page loads, so a second click does nothing.
  const busy = start.isPending || Boolean(start.data?.session);

  return (
    <div className="flex flex-col items-start gap-3">
      <SaveNotice here="/home" />
      {unfinished ? <p>{leftSentence(unfinished.left)}</p> : null}
      <div className="flex flex-wrap gap-3">
        {unfinished ? (
          <Button asChild size="lg">
            <Link href={`/study/${unfinished.id}`}>Continue</Link>
          </Button>
        ) : null}
        <Button
          size="lg"
          variant={unfinished ? 'outline' : undefined}
          disabled={busy}
          onClick={() =>
            start.mutate(undefined, {
              onSuccess: ({ session }) => {
                if (session) router.push(`/study/${session.id}`);
              },
            })
          }
        >
          {busy ? 'Preparing…' : unfinished ? 'Start a new session' : 'Start studying'}
        </Button>
      </div>
      {nothing ? (
        <Alert>
          There is nothing to study right now.
          {next ? ` Your next review is ${whenBack(new Date(next), new Date())}.` : null}
        </Alert>
      ) : null}
      {start.isError ? (
        <Alert tone="error">
          We could not start a session. Check your connection and try again.
        </Alert>
      ) : null}
    </div>
  );
}

const leftSentence = (left: number): string => {
  if (left === 0) return 'You have answered every question of your last session. See how it went.';
  return `You have an unfinished session with ${left === 1 ? 'one question' : `${left} questions`} left.`;
};

/** Null until the device has answered: the screen is then as it is without one. */
function useUnfinishedSession() {
  const { userId, store } = useAnswers();
  const [unfinished, setUnfinished] = useState<{ id: string; left: number } | null>(null);
  useEffect(() => {
    let isCurrent = true;
    void store.openSession(userId, new Date()).then((found) => {
      if (isCurrent) setUnfinished(found);
    });
    return () => {
      isCurrent = false;
    };
  }, [store, userId]);
  return unfinished;
}
