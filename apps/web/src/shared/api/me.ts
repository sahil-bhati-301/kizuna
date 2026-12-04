'use client';

import type { components } from '@kizuna/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApiClient } from './provider';

export type Me = components['schemas']['Me'];
export type UpdateSettings = components['schemas']['UpdateSettings'];

/** An API answer that was not a success; `status` 401 means "not signed in". */
export class ApiStatusError extends Error {
  constructor(readonly status: number) {
    super(`API answered ${status}`);
    this.name = 'ApiStatusError';
  }
}

export const ME_KEY = ['me'] as const;

/**
 * Onboarding is done once the goal screen saved (W06-6 Q2: the flag lives in `settings.ui`
 * until the `onboarded_at` column of W06-6 Q1 exists).
 */
export function isOnboarded(me: Me): boolean {
  return me.settings.ui['onboarded'] === true;
}

/** GET /v1/me. A 401 becomes an `ApiStatusError(401)`; the guard turns that into a redirect. */
export function useMe() {
  const api = useApiClient();
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async (): Promise<Me> => {
      const { data, response } = await api.GET('/v1/me');
      if (data) return data;
      throw new ApiStatusError(response.status);
    },
  });
}

/** PATCH /v1/me/settings; on success the cached profile is refreshed from the answer. */
export function useUpdateSettings() {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: UpdateSettings) => {
      const { data, response } = await api.PATCH('/v1/me/settings', { body });
      if (!data) throw new ApiStatusError(response.status);
      return data;
    },
    onSuccess: (result) => {
      queryClient.setQueryData<Me | undefined>(ME_KEY, (old) =>
        old ? { ...old, user: result.user, settings: result.settings } : old,
      );
    },
  });
}
