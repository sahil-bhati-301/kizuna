'use client';

import { Alert, Button } from '@kizuna/ui';
import { useRouter } from 'next/navigation';
import { useStartSession } from '../../shared/api';
import { whenBack } from './when-back';

/** Plans a session and opens it, or says when there is something to study again. */
export function StartSession() {
  const router = useRouter();
  const start = useStartSession();
  const nothing = start.data && !start.data.session;
  const next = start.data?.nextReviewAt;
  // Stays busy while the session page loads, so a second click does nothing.
  const busy = start.isPending || Boolean(start.data?.session);

  return (
    <div className="flex flex-col items-start gap-3">
      <Button
        size="lg"
        disabled={busy}
        onClick={() =>
          start.mutate(undefined, {
            onSuccess: ({ session }) => {
              if (session) router.push(`/study/${session.id}`);
            },
          })
        }
      >
        {busy ? 'Preparing…' : 'Start studying'}
      </Button>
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
