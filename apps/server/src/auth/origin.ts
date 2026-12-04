import { ForbiddenError } from '@kizuna/kernel';
import type { FastifyRequest } from 'fastify';
import './path.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Paths whose mutations need an allowed Origin (W06-1 AC5). */
const isGuarded = (path: string) =>
  path === '/v1' || path.startsWith('/v1/') || path === '/auth' || path.startsWith('/auth/');

const first = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

function originOf(referer: string): string | undefined {
  try {
    return new URL(referer).origin;
  } catch {
    return undefined;
  }
}

/**
 * CSRF guard (account.md §7.4: SameSite plus an Origin check on every mutation). A non-GET, HEAD or
 * OPTIONS request to /v1/* or /auth/* passes only when its `Origin` (or, when that is absent, the
 * origin of its `Referer`) is exactly one of `allowed`. Anything else, a missing header included,
 * is a 403.
 */
export function createOriginCheck(allowed: readonly string[]) {
  const origins = new Set(allowed);
  return async (request: FastifyRequest): Promise<void> => {
    if (SAFE_METHODS.has(request.method)) return;
    // The matched route pattern and the decoded path, never the raw URL: Fastify routes
    // `/%761/things` to /v1/things. A path that cannot be decoded is guarded too.
    const path = request.apiPath;
    const pattern = request.routeOptions.url;
    const guarded =
      path === null || isGuarded(path) || (pattern !== undefined && isGuarded(pattern));
    if (!guarded) return;
    const origin = first(request.headers.origin);
    const referer = first(request.headers.referer);
    const source = origin !== undefined ? origin : referer ? originOf(referer) : undefined;
    if (source === undefined || !origins.has(source)) {
      throw new ForbiddenError('This request must come from the Kizuna web app.');
    }
  };
}
