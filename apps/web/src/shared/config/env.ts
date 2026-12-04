import { z } from 'zod';

const envSchema = z.object({
  /** Origin of the Fastify API that `/api/*` is proxied to. No path, no trailing slash. */
  API_ORIGIN: z
    .string()
    .url()
    .refine((v) => URL.canParse(v) && new URL(v).pathname === '/' && !v.endsWith('/'), {
      message: 'must be an origin only, such as http://localhost:3001',
    })
    .default('http://localhost:3001'),
});

export interface WebConfig {
  apiOrigin: string;
}

export class WebConfigError extends Error {}

/** Parse the environment; the message names each bad variable, never its value. */
export function parseWebConfig(env: Record<string, string | undefined>): WebConfig {
  const result = envSchema.safeParse({ API_ORIGIN: env.API_ORIGIN || undefined });
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0] ?? 'env')))];
    throw new WebConfigError(`Invalid web configuration: ${names.join(', ')}`);
  }
  return { apiOrigin: result.data.API_ORIGIN };
}
