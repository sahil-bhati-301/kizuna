/**
 * Better Auth calls through the same-origin proxy. They are not in the contracts route table
 * (the `/auth/*` mount is the one exception, W06-1), so this is a small hand-written wrapper.
 */

/** Why a sign-in request failed, in terms the page can show. */
export class AuthRequestError extends Error {
  constructor(
    readonly kind: 'invalid' | 'rate-limited' | 'network' | 'server',
    readonly retryAfterSeconds?: number,
  ) {
    super(kind);
    this.name = 'AuthRequestError';
  }
}

export interface AuthApi {
  /** Emails a sign-in link. `callbackURL` is a same-origin path. */
  requestMagicLink(input: { email: string; timezone: string; callbackURL: string }): Promise<void>;
  /** Starts Google sign-in and returns the URL to send the browser to. */
  startGoogle(input: { timezone: string; callbackURL: string }): Promise<string>;
  signOut(): Promise<void>;
}

async function post(doFetch: typeof fetch, path: string, body: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await doFetch(`/api/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new AuthRequestError('network');
  }
  if (res.ok) return res;
  if (res.status === 429) {
    const retry = Number(res.headers.get('retry-after'));
    throw new AuthRequestError(
      'rate-limited',
      Number.isFinite(retry) && retry > 0 ? retry : undefined,
    );
  }
  throw new AuthRequestError(res.status >= 400 && res.status < 500 ? 'invalid' : 'server');
}

export function createAuthApi(doFetch: typeof fetch = (...args) => fetch(...args)): AuthApi {
  return {
    async requestMagicLink({ email, timezone, callbackURL }) {
      await post(doFetch, '/sign-in/magic-link', { email, timezone, callbackURL });
    },
    async startGoogle({ timezone, callbackURL }) {
      const res = await post(doFetch, '/sign-in/social', {
        provider: 'google',
        timezone,
        callbackURL,
        disableRedirect: true,
      });
      const { url } = (await res.json()) as { url?: string };
      if (!url) throw new AuthRequestError('server');
      return url;
    },
    async signOut() {
      await post(doFetch, '/sign-out', {});
    },
  };
}
