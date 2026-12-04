'use client';

import { Card, CardContent, CardDescription, CardHeader } from '@kizuna/ui';
import { useMe } from '../../shared/api';

/** Placeholder until W08 brings the real Home. */
export function HomeView() {
  const { data } = useMe();
  const goal = data?.settings.dailyGoal;
  return (
    <Card>
      <CardHeader>
        <h2 className="text-xl font-semibold">Welcome</h2>
        <CardDescription>Your first study session will appear here soon.</CardDescription>
      </CardHeader>
      <CardContent>
        {goal === undefined ? null : (
          <p>
            Daily goal:{' '}
            <span className="font-medium">
              {goal === 'clear-all-due' ? 'clear all due' : `${goal} minutes`}
            </span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
