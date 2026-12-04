'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { createWebApiClient, type WebApiClient } from './client';

const ApiClientContext = createContext<WebApiClient | null>(null);

/** Supplies the API client and a TanStack Query client. Pass `client` to stub the API in tests. */
export function ApiProvider({ children, client }: { children: ReactNode; client?: WebApiClient }) {
  const [api] = useState(() => client ?? createWebApiClient());
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 15_000 } } }),
  );
  return (
    <ApiClientContext.Provider value={api}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ApiClientContext.Provider>
  );
}

export function useApiClient(): WebApiClient {
  const client = useContext(ApiClientContext);
  if (!client) throw new Error('useApiClient needs an ApiProvider');
  return client;
}
