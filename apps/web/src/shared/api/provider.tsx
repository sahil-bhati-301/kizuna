'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { createAuthApi, type AuthApi } from './auth';
import { createWebApiClient, type WebApiClient } from './client';

const ApiClientContext = createContext<WebApiClient | null>(null);
const AuthApiContext = createContext<AuthApi | null>(null);

/** Supplies the API client and a TanStack Query client. Pass `client` to stub the API in tests. */
export function ApiProvider({
  children,
  client,
  authApi,
}: {
  children: ReactNode;
  client?: WebApiClient;
  /** Stub for the Better Auth calls in tests. */
  authApi?: AuthApi;
}) {
  const [api] = useState(() => client ?? createWebApiClient());
  const [auth] = useState(() => authApi ?? createAuthApi());
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 15_000 } } }),
  );
  return (
    <ApiClientContext.Provider value={api}>
      <AuthApiContext.Provider value={auth}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </AuthApiContext.Provider>
    </ApiClientContext.Provider>
  );
}

export function useApiClient(): WebApiClient {
  const client = useContext(ApiClientContext);
  if (!client) throw new Error('useApiClient needs an ApiProvider');
  return client;
}

export function useAuthApi(): AuthApi {
  const auth = useContext(AuthApiContext);
  if (!auth) throw new Error('useAuthApi needs an ApiProvider');
  return auth;
}
