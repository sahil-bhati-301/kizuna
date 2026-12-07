'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { SignInForm } from '../../../features/auth/sign-in-form';
import { useMe } from '../../../shared/api';
import { safeNext } from '../../../shared/nav/next-path';

/** A signed-in visitor goes straight on (the guard sends them to onboarding if needed). */
export function SignInView() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const me = useMe();
  const signedIn = me.data !== undefined;
  useEffect(() => {
    if (signedIn) router.replace(next);
  }, [signedIn, next, router]);
  // A 401 is the normal case here; any other error still lets the visitor try to sign in.
  if (signedIn) {
    return (
      <main className="mx-auto min-h-dvh max-w-md p-6">
        <p role="status">Taking you to your account…</p>
      </main>
    );
  }
  return <SignInForm next={next} />;
}
