'use client';

import { Card, CardContent, CardDescription, CardHeader } from '@kizuna/ui';
import { useMe } from '../../shared/api';
import { StartSession } from '../session/start-session';

/** A first Home: the goal and the way into a session. The real one is W13-1. */
export function HomeView() {
  const { data } = useMe();
  const goal = data?.settings.dailyGoal;
  return (
    <Card>
      <CardHeader>
        <h2 className="text-xl font-semibold">Welcome</h2>
        <CardDescription>Reviews that are due come first, then new kanji.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {goal === undefined ? null : (
          <p>
            Daily goal:{' '}
            <span className="font-medium">
              {goal === 'clear-all-due' ? 'clear all due' : `${goal} minutes`}
            </span>
          </p>
        )}
        <StartSession />
      </CardContent>
    </Card>
  );
}
