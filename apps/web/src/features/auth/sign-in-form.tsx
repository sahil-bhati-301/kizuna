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
} from '@kizuna/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AuthRequestError, useAuthApi } from '../../shared/api';
import { browserTimezone } from '../../shared/nav/next-path';

export const RESEND_SECONDS = 60;

type Status =
  { kind: 'idle' } | { kind: 'sent'; email: string } | { kind: 'error'; message: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function messageFor(error: unknown): string {
  if (error instanceof AuthRequestError) {
    if (error.kind === 'rate-limited') {
      const wait = error.retryAfterSeconds
        ? ` Try again in about ${Math.ceil(error.retryAfterSeconds / 60)} minute(s).`
        : ' Wait a few minutes and try again.';
      return `Too many sign-in attempts.${wait}`;
    }
    if (error.kind === 'network') {
      return 'We could not reach the server. Check your connection and try again.';
    }
    if (error.kind === 'invalid') return 'Enter a valid email address.';
  }
  return 'Something went wrong on our side. Try again in a moment.';
}

/**
 * Email link and Google sign-in. `next` is a same-origin path already checked by `safeNext`.
 * After each submit, focus moves to the message so screen readers announce the result.
 */
export function SignInForm({
  next,
  navigate = (url) => window.location.assign(url),
}: {
  next: string;
  navigate?: (url: string) => void;
}) {
  const auth = useAuthApi();
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [sending, setSending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const message = useRef<HTMLDivElement>(null);

  // Focus the message after every submit result (sent, resent or error).
  useEffect(() => {
    if (status.kind === 'sent' || status.kind === 'error') message.current?.focus();
  }, [status.kind, attempt]);

  // The countdown follows the clock, not a chain of timeouts, so a slow tab never drifts.
  useEffect(() => {
    if (sentAt === null) return;
    const tick = () => {
      const left = Math.max(0, RESEND_SECONDS - Math.floor((Date.now() - sentAt) / 1000));
      setSecondsLeft(left);
      if (left === 0) clearInterval(id);
    };
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [sentAt]);

  async function send(address: string) {
    const trimmed = address.trim();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setStatus({
        kind: 'error',
        message: 'Enter a valid email address, such as you@example.com.',
      });
      setAttempt((n) => n + 1);
      return;
    }
    setSending(true);
    try {
      await auth.requestMagicLink({
        email: trimmed,
        timezone: browserTimezone(),
        callbackURL: next,
      });
      setStatus({ kind: 'sent', email: trimmed });
      setSecondsLeft(RESEND_SECONDS);
      setSentAt(Date.now());
    } catch (error) {
      setStatus({ kind: 'error', message: messageFor(error) });
    }
    setSending(false);
    setAttempt((n) => n + 1);
  }

  async function google() {
    try {
      navigate(await auth.startGoogle({ timezone: browserTimezone(), callbackURL: next }));
    } catch (error) {
      setStatus({ kind: 'error', message: messageFor(error) });
      setAttempt((n) => n + 1);
    }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(email);
  };

  const busy = sending;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md items-center p-6">
      <Card className="w-full">
        <CardHeader>
          <h1 className="text-2xl font-semibold leading-tight">Sign in to Kizuna</h1>
          <CardDescription>We email you a link. No password needed.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {status.kind === 'sent' ? (
            <>
              <Alert ref={message}>
                <p className="font-medium">Check your email</p>
                <p>
                  We sent a sign-in link to {status.email}. It works once and expires in 15 minutes.
                </p>
              </Alert>
              <Button
                variant="outline"
                disabled={secondsLeft > 0 || busy}
                onClick={() => void send(status.email)}
              >
                {secondsLeft > 0 ? `Resend link in ${secondsLeft} s` : 'Resend link'}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setStatus({ kind: 'idle' });
                  setSecondsLeft(0);
                  setSentAt(null);
                }}
              >
                Use a different email
              </Button>
            </>
          ) : (
            <>
              {status.kind === 'error' ? (
                <Alert tone="error" ref={message} id="sign-in-message">
                  {status.message}
                </Alert>
              ) : null}
              <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
                <div>
                  <Label htmlFor="email">Email address</Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    aria-invalid={status.kind === 'error' ? true : undefined}
                    aria-describedby={status.kind === 'error' ? 'sign-in-message' : undefined}
                    required
                  />
                </div>
                <Button type="submit" disabled={busy}>
                  {busy ? 'Sending…' : 'Email me a sign-in link'}
                </Button>
              </form>
              <p className="text-center text-sm text-muted-foreground" aria-hidden>
                or
              </p>
              <Button variant="outline" onClick={() => void google()} disabled={busy}>
                Continue with Google
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
