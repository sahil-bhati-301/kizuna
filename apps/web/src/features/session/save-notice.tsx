import { Alert, Button } from '@kizuna/ui';
import Link from 'next/link';
import { signInUrl } from '../../shared/nav/next-path';
import { useAnswers, useOutboxStatus } from './answers-provider';

/** What the learner should know about answers that are not saved. `here`: where to go on after signing in. */
export function SaveNotice({ here }: { here: string }) {
  const { outbox } = useAnswers();
  const { failing, signedOut, kept, lost } = useOutboxStatus();
  return (
    <>
      {failing ? (
        <Alert>
          Your answers are not saved yet. We keep trying.{' '}
          {kept
            ? 'They are also kept on this device, so you can close this page.'
            : 'Please leave this page open.'}
        </Alert>
      ) : null}
      {signedOut ? (
        <Alert>
          You are signed out, so your answers are not saved yet.{' '}
          {kept
            ? 'They are kept on this device and sent when you sign in again.'
            : 'Please leave this page open, sign in again in a new tab, and come back here.'}{' '}
          <Link
            href={signInUrl(here)}
            target={kept ? undefined : '_blank'}
            className="font-medium underline"
          >
            Sign in
          </Link>
        </Alert>
      ) : null}
      {lost > 0 ? (
        <Alert tone="error">
          <p>
            {lost === 1 ? 'One answer' : `${lost} answers`} could not be saved. The session may be
            too old, or no longer available.
          </p>
          <Button variant="outline" size="sm" className="mt-2" onClick={outbox.dismissLost}>
            OK
          </Button>
        </Alert>
      ) : null}
    </>
  );
}
