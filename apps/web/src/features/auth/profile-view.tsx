'use client';

import { useMe } from '../../shared/api';
import { SignOutButton } from './sign-out-button';

export function ProfileView() {
  const { data } = useMe();
  return (
    <>
      {data ? <p className="text-muted-foreground">Signed in as {data.user.email}</p> : null}
      <SignOutButton />
    </>
  );
}
