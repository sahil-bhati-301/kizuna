'use client';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@kizuna/ui';
import { useReady } from '../../shared/api';

/** Shows the content release the API serves, read from /api/ready. */
export function ReleaseCard() {
  const { data, error, isPending } = useReady();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Content release</CardTitle>
        <CardDescription>Read from the API through the same-origin proxy.</CardDescription>
      </CardHeader>
      <CardContent>
        {isPending ? (
          <p role="status">Checking the API…</p>
        ) : error ? (
          <p role="alert">The API is not ready: {error.message}</p>
        ) : (
          <p>
            Release{' '}
            <span data-testid="release-semver" className="font-mono font-semibold">
              {data.release.semver}
            </span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
