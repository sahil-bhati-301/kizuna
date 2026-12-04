import { createApiClient } from '@kizuna/contracts';

export type WebApiClient = ReturnType<typeof createApiClient>;

export interface WebApiClientOptions {
  /** Defaults to the page's own origin plus `/api` (the Next.js rewrite). */
  baseUrl?: string;
  fetch?: (request: Request) => Promise<Response>;
}

/** The contracts client pointed at the same-origin `/api` proxy. */
export function createWebApiClient(options: WebApiClientOptions = {}): WebApiClient {
  // During server rendering no query runs (useQuery fetches in the browser only), so the origin is a stand-in.
  const origin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
  const baseUrl = options.baseUrl ?? `${origin}/api`;
  return createApiClient(options.fetch ? { baseUrl, fetch: options.fetch } : { baseUrl });
}
