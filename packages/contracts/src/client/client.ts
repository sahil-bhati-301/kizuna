import createClient, { type ClientOptions } from 'openapi-fetch';
import type { paths } from './schema.js';

export type { paths, components, operations } from './schema.js';

/** Typed API client generated from openapi.json. Pass `fetch` to stub it in tests. */
export function createApiClient(options: ClientOptions) {
  return createClient<paths>(options);
}
