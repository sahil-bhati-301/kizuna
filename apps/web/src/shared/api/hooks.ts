'use client';

import { useQuery } from '@tanstack/react-query';
import { useApiClient } from './provider';

/** GET /ready through the proxy. A 503 (problem+json) becomes a query error. */
export function useReady() {
  const api = useApiClient();
  return useQuery({
    queryKey: ['ready'],
    queryFn: async () => {
      const { data, error, response } = await api.GET('/ready');
      if (data) return data;
      const detail = (error as { detail?: string } | undefined)?.detail;
      throw new Error(detail ?? `API answered ${response.status}`);
    },
  });
}
