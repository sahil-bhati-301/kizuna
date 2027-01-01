'use client';

import { Alert, Button } from '@kizuna/ui';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Fragment, useEffect, type ReactNode } from 'react';
import { ApiStatusError, isOnboarded, useMe } from '../../shared/api';
import { signInUrl } from '../../shared/nav/next-path';

/**
 * Guards the (app) routes on the client (they render client-side, web.md 7.1). No session
 * (`GET /v1/me` 401) goes to `/sign-in?next=<here>`; a signed-in user who has not picked a goal
 * goes to `/onboarding`. Children render only for an onboarded user.
 */
export function AuthGuard({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const here = search ? `${pathname}?${search}` : pathname;
  const me = useMe();

  const signedOut = me.error instanceof ApiStatusError && me.error.status === 401;
  const needsOnboarding = me.data !== undefined && !isOnboarded(me.data);

  useEffect(() => {
    if (signedOut) router.replace(signInUrl(here));
    else if (needsOnboarding) router.replace(`/onboarding?next=${encodeURIComponent(here)}`);
  }, [signedOut, needsOnboarding, here, router]);

  // Nothing of one learner stays on the screen when another one signs in, in another tab.
  if (me.data && !needsOnboarding) return <Fragment key={me.data.user.id}>{children}</Fragment>;
  if (me.error && !signedOut) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-start gap-3 p-6">
        <Alert tone="error">
          We could not load your account. Check your connection and try again.
        </Alert>
        <Button onClick={() => void me.refetch()}>Try again</Button>
      </main>
    );
  }
  return (
    <main className="mx-auto min-h-dvh max-w-md p-6">
      <p role="status">Loading…</p>
    </main>
  );
}
