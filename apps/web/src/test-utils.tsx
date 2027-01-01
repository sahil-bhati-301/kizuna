import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
import { createAnswerStore, type AnswerStore } from './features/session/answer-store';
import { AnswersProvider } from './features/session/answers-provider';
import { ApiProvider, createWebApiClient, type AuthApi } from './shared/api';

export const routerMock = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };

export const meBody = (over: { onboarded?: boolean } = {}, goal: unknown = 10) => ({
  user: {
    id: '0193e000-0000-7000-8000-00000000000a',
    email: 'a@example.test',
    displayName: null,
    locale: null,
    timezone: 'UTC',
    dayStartHour: 4,
  },
  settings: {
    dailyGoal: goal,
    desiredRetention: 0.9,
    newPerDayMax: 5,
    track: 'default',
    reminders: {},
    ui: {},
  },
  entitlements: [],
  onboarded: over.onboarded ?? false,
  release: { semver: '1.0.0' },
});

export const problem = (status: number) =>
  Response.json(
    { type: 'about:blank', title: 'x', status, detail: 'x', instance: '/v1/me', requestId: 'r' },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

export function renderWithApi(
  ui: ReactElement,
  opts: {
    fetch?: (r: Request) => Promise<Response>;
    authApi?: Partial<AuthApi>;
    /** The learner whose answers are kept, and where; else the one of `meBody`, in memory. */
    userId?: string;
    store?: AnswerStore;
  } = {},
): { authApi: AuthApi } {
  const authApi: AuthApi = {
    requestMagicLink: vi.fn(async () => {}),
    startGoogle: vi.fn(async () => 'https://accounts.google.test/auth'),
    signOut: vi.fn(async () => {}),
    ...opts.authApi,
  };
  const client = createWebApiClient({
    baseUrl: 'http://localhost/api',
    fetch: opts.fetch ?? (async () => problem(401)),
  });
  return {
    authApi,
    ...render(
      <ApiProvider client={client} authApi={authApi}>
        <AnswersProvider
          userId={opts.userId ?? meBody().user.id}
          store={opts.store ?? createAnswerStore()}
        >
          {ui}
        </AnswersProvider>
      </ApiProvider>,
    ),
  };
}
