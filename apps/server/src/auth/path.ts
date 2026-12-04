/**
 * The request path as routing sees it (W06-1 review): percent-decoded, repeated slashes collapsed,
 * no trailing slash, no query. Fastify decodes before it routes, so `/%761/things` reaches
 * `/v1/things`; guards and limits must compare this form, never the raw URL. Null when the path
 * cannot be decoded.
 */
export function normalisePath(url: string): string | null {
  const raw = url.split('?')[0] ?? '';
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const collapsed = decoded.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') || '/' : collapsed;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** `normalisePath(request.url)`, set by the first onRequest hook in `buildApp`. */
    apiPath: string | null;
  }
}
