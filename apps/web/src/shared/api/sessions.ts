'use client';

import type { components } from '@kizuna/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useCallback, useRef } from 'react';
import { ApiStatusError } from './me';
import { useApiClient } from './provider';

type Schemas = components['schemas'];
export type StudySession = Schemas['Session'];
export type SubmittedAnswer = Schemas['SubmittedAnswer'];
export type AnswerOutcome = Schemas['AnswerOutcome'];
export type SessionSummary = Schemas['SessionSummary'];

/**
 * POST /v1/sessions. The key stays the same until a request succeeds, so a double click or a retry
 * after a lost reply never makes a second session.
 */
export function useStartSession() {
  const api = useApiClient();
  const key = useRef<string | null>(null);
  return useMutation({
    mutationFn: async () => {
      key.current ??= crypto.randomUUID();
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

/**
 * GET /v1/sessions/{id}, read once: afterwards the screen itself knows what was answered.
 * `answersSent` is waited for first, so that the progress includes them.
 */
export function useStudySession(id: string, answersSent: () => Promise<void>) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['session', id],
    staleTime: Infinity,
    // Not kept once the screen is left: coming back must show the answers given since.
    gcTime: 0,
    queryFn: async (): Promise<StudySession> => {
      await answersSent();
      const { data, response } = await api.GET('/v1/sessions/{id}', { params: { path: { id } } });
      if (!data) throw new ApiStatusError(response.status);
      return data;
    },
  });
}

/** POST /v1/sessions/{id}/answers. Rejects with `ApiStatusError`, or the network's own error. */
export function useSendAnswers(id: string) {
  const api = useApiClient();
  return useCallback(
    async (answers: SubmittedAnswer[]): Promise<AnswerOutcome[]> => {
      const { data, response } = await api.POST('/v1/sessions/{id}/answers', {
        params: { path: { id } },
        body: { answers },
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!data) throw new ApiStatusError(response.status);
      return data.answers;
    },
    [api, id],
  );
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
