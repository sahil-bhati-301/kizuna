'use client';

import type { components } from '@kizuna/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useCallback, useRef } from 'react';
import { newId } from '../ids';
import { ApiStatusError } from './me';
import { useApiClient } from './provider';

type Schemas = components['schemas'];
export type StudySession = Schemas['Session'];
export type SubmittedAnswer = Schemas['SubmittedAnswer'];
export type AnswerOutcome = Schemas['AnswerOutcome'];
export type SessionSummary = Schemas['SessionSummary'];

/**
 * POST /v1/sessions. The key stays the same until a request succeeds, so a double click or a retry
 * after a lost reply never makes a second session. `before` is waited for first.
 */
export function useStartSession(before: () => Promise<void>) {
  const api = useApiClient();
  const key = useRef<string | null>(null);
  return useMutation({
    mutationFn: async () => {
      await before();
      key.current ??= newId();
      const { data, response } = await api.POST('/v1/sessions', {
        params: { header: { 'Idempotency-Key': key.current } },
        body: { mode: 'daily' },
      });
      if (!data) throw new ApiStatusError(response.status);
      return data;
    },
    onSuccess: () => {
      key.current = null;
    },
  });
}

/** A reply that takes longer counts as lost: the answers are sent again. */
const SEND_TIMEOUT_MS = 20_000;
const MARK_TIMEOUT_MS = 10_000;

/**
 * GET /v1/sessions/{id}, read once: afterwards the screen itself knows what was answered. `kept` is
 * what the device knows about it, read after the reply so that it is not older than the progress.
 */
export function useStudySession<T>(userId: string, id: string, readKept: () => Promise<T>) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['session', id, userId],
    staleTime: Infinity,
    // Not kept once the screen is left: coming back must show the answers given since.
    gcTime: 0,
    queryFn: async (): Promise<{ session: StudySession; kept: T }> => {
      const { data, response } = await api.GET('/v1/sessions/{id}', { params: { path: { id } } });
      if (!data) throw new ApiStatusError(response.status);
      return { session: data, kept: await readKept() };
    },
  });
}

/**
 * POST /v1/sessions/{id}/answers. Rejects with `ApiStatusError`, or the network's own error. If
 * somebody else has signed in since, in another tab, the server does not find this learner's
 * session: that is a 401 here, because the answers are still good.
 */
export function useSendAnswers(userId: string) {
  const api = useApiClient();
  return useCallback(
    async (id: string, answers: SubmittedAnswer[]): Promise<AnswerOutcome[]> => {
      const { data, response } = await api.POST('/v1/sessions/{id}/answers', {
        params: { path: { id } },
        body: { answers },
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        // The request goes on when the page is closed.
        keepalive: true,
      });
      if (data) return data.answers;
      if (response.status === 404) {
        const me = await api.GET('/v1/me', { signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
        if (!me.data) throw new ApiStatusError(me.response.status);
        if (me.data.user.id !== userId) throw new ApiStatusError(401);
      }
      throw new ApiStatusError(response.status);
    },
    [api, userId],
  );
}

/**
 * "I already know this" (W10-6): POST /v1/items/kanji/{id}/actions. `variables` is the kanji last
 * sent. Trying again is safe with any key: the server finds what the first request started.
 */
export function useMarkKnown() {
  const api = useApiClient();
  return useMutation({
    mutationFn: async (kanji: string): Promise<void> => {
      const { data, response } = await api.POST('/v1/items/{type}/{id}/actions', {
        params: {
          path: { type: 'kanji', id: kanji },
          header: { 'Idempotency-Key': newId() },
        },
        body: { action: 'known' },
        // The learner waits for it, and may do the lesson instead.
        signal: AbortSignal.timeout(MARK_TIMEOUT_MS),
      });
      if (!data) throw new ApiStatusError(response.status);
    },
  });
}

/** POST /v1/sessions/{id}/complete once `ready`; the server gives a repeat the same summary. */
export function useCompletedSession(id: string, ready: boolean) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['session', id, 'summary'],
    enabled: ready,
    staleTime: Infinity,
    queryFn: async (): Promise<SessionSummary> => {
      const { data, response } = await api.POST('/v1/sessions/{id}/complete', {
        params: { path: { id } },
      });
      if (!data) throw new ApiStatusError(response.status);
      return data.summary;
    },
  });
}
