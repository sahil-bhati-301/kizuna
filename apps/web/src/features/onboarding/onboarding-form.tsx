'use client';

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  Input,
  Label,
  cn,
} from '@kizuna/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { ApiStatusError, isOnboarded, useMe, useUpdateSettings, type Me } from '../../shared/api';
import { browserTimezone, signInUrl } from '../../shared/nav/next-path';

type Goal = 5 | 10 | 20 | 'clear-all-due';

const GOALS: { value: Goal; label: string; hint: string }[] = [
  { value: 5, label: '5 minutes', hint: 'A light daily habit' },
  { value: 10, label: '10 minutes', hint: 'A steady pace' },
  { value: 20, label: '20 minutes', hint: 'A serious push' },
  { value: 'clear-all-due', label: 'Clear all due', hint: 'Work through every review that is due' },
];

/** IANA zones the browser knows; falls back to a short list where `supportedValuesOf` is missing. */
export function timezoneList(extra: string[]): string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = ['UTC', 'Europe/London', 'America/New_York', 'Asia/Tokyo'];
  }
  return [...new Set([...extra, ...zones])].sort();
}

/**
 * First-visit goal and timezone. Saves both in one `PATCH /v1/me/settings` and marks onboarding done.
 * `next` is a same-origin path already checked by `safeNext`.
 */
export function OnboardingForm({ next }: { next: string }) {
  const router = useRouter();
  const me = useMe();
  const signedOut = me.error instanceof ApiStatusError && me.error.status === 401;
  const done = me.data !== undefined && isOnboarded(me.data);

  useEffect(() => {
    if (signedOut) router.replace(signInUrl(next));
    else if (done) router.replace(next);
  }, [signedOut, done, next, router]);

  if (me.data && !done) return <GoalForm me={me.data} next={next} />;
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

function GoalForm({ me, next }: { me: Me; next: string }) {
  const router = useRouter();
  const update = useUpdateSettings();
  const detected = browserTimezone();
  const zones = useMemo(
    () => timezoneList([detected, me.user.timezone]),
    [detected, me.user.timezone],
  );
  const [goal, setGoal] = useState<Goal>(me.settings.dailyGoal as Goal);
  const [timezone, setTimezone] = useState(detected);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const message = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (error) message.current?.focus();
  }, [error, attempt]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const zone = timezone.trim();
    if (!zones.includes(zone)) {
      setError('Choose a timezone from the list, for example Europe/London.');
      setAttempt((n) => n + 1);
      return;
    }
    setError(null);
    try {
      await update.mutateAsync({ dailyGoal: goal, timezone: zone, completeOnboarding: true });
      router.replace(next);
    } catch {
      setError('We could not save your choices. Check your connection and try again.');
      setAttempt((n) => n + 1);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-lg items-center p-6">
      <Card className="w-full">
        <CardHeader>
          <h1 className="text-2xl font-semibold leading-tight">Set your daily goal</h1>
          <CardDescription>You can change this later in Settings.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void onSubmit(e)} noValidate className="flex flex-col gap-6">
            {error ? (
              <Alert tone="error" ref={message}>
                {error}
              </Alert>
            ) : null}
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">How much time each day?</legend>
              {GOALS.map((option) => {
                const id = `goal-${option.value}`;
                return (
                  <label
                    key={id}
                    htmlFor={id}
                    className={cn(
                      'flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-input p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
                      goal === option.value && 'border-primary bg-accent',
                    )}
                  >
                    <input
                      id={id}
                      type="radio"
                      name="dailyGoal"
                      value={String(option.value)}
                      checked={goal === option.value}
                      onChange={() => setGoal(option.value)}
                      className="size-4"
                    />
                    <span>
                      <span className="block text-sm font-medium">{option.label}</span>
                      <span className="block text-xs text-muted-foreground">{option.hint}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
            <div>
              <Label htmlFor="timezone">Your timezone</Label>
              <Input
                id="timezone"
                name="timezone"
                list={listId}
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                aria-describedby="timezone-hint"
              />
              <datalist id={listId}>
                {zones.map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
              <p id="timezone-hint" className="mt-1 text-xs text-muted-foreground">
                We detected {detected}. Type to search the list. Your learning day follows this
                zone.
              </p>
            </div>
            <Button type="submit" disabled={update.isPending}>
              {update.isPending ? 'Saving…' : 'Save and continue'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
