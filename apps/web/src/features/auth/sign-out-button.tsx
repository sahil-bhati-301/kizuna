'use client';

import { Alert, Button } from '@kizuna/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useContext, useState } from 'react';
import { useAuthApi } from '../../shared/api';
import { AnswersContext } from '../session/answers-provider';

/**
 * Ends the session, clears every cached query and the saved answers on the device (so no one's data
 * lingers) and goes to sign-in. Unsaved answers stay until this learner signs in again (W11-3).
 */
export function SignOutButton() {
  const auth = useAuthApi();
  const queryClient = useQueryClient();
  const router = useRouter();
  const answers = useContext(AnswersContext);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setBusy(true);
    setFailed(false);
    try {
      await auth.signOut();
    } catch {
      setBusy(false);
      setFailed(true);
      return;
    }
    answers?.outbox.stop();
    await answers?.store.forgetSaved(answers.userId);
    await queryClient.cancelQueries();
    queryClient.clear();
    router.replace('/sign-in');
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <Button variant="outline" onClick={() => void signOut()} disabled={busy}>
        Sign out
      </Button>
      {failed ? <Alert tone="error">We could not sign you out. Try again.</Alert> : null}
    </div>
  );
}
