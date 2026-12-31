import { z } from 'zod';

const logLevels = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** The web app's local origin; the default `WEB_ORIGINS` outside production. */
const DEV_WEB_ORIGIN = 'http://localhost:3000';

/** True for a bare http(s) origin: scheme, host and optional port, nothing else. */
function isOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
}

/** Environment of the API and worker. The only place the variable names are listed. */
export const configSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1, 'is required'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(logLevels).default('info'),
  /** HMAC key for hashing user IDs in logs (Q1a). Never logged. */
  LOG_HASH_KEY: z.string().min(16, 'must be at least 16 characters'),
  /**
   * Origins of the web app, comma-separated (W06-1 AC5): the only origins whose mutations the API
   * accepts, and Better Auth's trusted origins.
   */
  WEB_ORIGINS: z
    .string()
    .default(DEV_WEB_ORIGIN)
    .transform((value, ctx) => {
      const list = value
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '');
      if (list.length === 0 || !list.every(isOrigin)) {
        ctx.addIssue({
          code: 'custom',
          message: 'must be a comma-separated list of origins such as https://kizuna.app',
        });
        return z.NEVER;
      }
      return list;
    }),
  /** Behind a proxy: take the client IP from X-Forwarded-For (W06-1 AC6). Off by default. */
  TRUST_PROXY: z
    .enum(['true', 'false', '1', '0'], { message: 'must be true or false' })
    .default('false')
    .transform((value) => value === 'true' || value === '1'),
  /** Login of `kizuna_auth` (W06-1 Q2a). Required in production; elsewhere DATABASE_URL is used. */
  AUTH_DATABASE_URL: z.string().min(1).optional(),
  /** Better Auth's signing secret. Required in production; never logged. */
  AUTH_SECRET: z.string().min(32, 'must be at least 32 characters').optional(),
  /** Public URL of the auth routes through the web proxy, e.g. https://kizuna.app/api/auth. */
  AUTH_BASE_URL: z.url({ message: 'must be a URL' }).optional(),
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  /** Resend (W06-1 AC2): required in production; dev and test use the in-memory outbox. */
  RESEND_API_KEY: z.string().min(1).optional(),
  MAIL_FROM: z.string().min(3).optional(),
  /**
   * The content network that holds `releases/<semver>/` (W10-4), e.g. https://cdn.kizuna.app.
   * Without it, and without local files, the browser gets no kanji details; studying still works.
   */
  CONTENT_BASE_URL: z.url({ protocol: /^https?$/, message: 'must be an http(s) URL' }).optional(),
  /** Development only: the folder with `<semver>/web-index.json`, served by the API itself. */
  CONTENT_FILES_DIR: z.string().min(1).optional(),
});
export type Config = z.infer<typeof configSchema>;

/** Variables production cannot run without (W06-1). Development and test have fallbacks. */
const PRODUCTION_REQUIRED = [
  'AUTH_DATABASE_URL',
  'AUTH_SECRET',
  'AUTH_BASE_URL',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'RESEND_API_KEY',
  'MAIL_FROM',
] as const;

const apiConfigSchema = configSchema.superRefine((config, ctx) => {
  if (config.NODE_ENV !== 'production') return;
  if (config.WEB_ORIGINS.length === 1 && config.WEB_ORIGINS[0] === DEV_WEB_ORIGIN) {
    ctx.addIssue({ code: 'custom', path: ['WEB_ORIGINS'], message: 'must be set in production' });
  }
  for (const name of PRODUCTION_REQUIRED) {
    if (config[name] === undefined) {
      ctx.addIssue({ code: 'custom', path: [name], message: 'is required in production' });
    }
  }
});

/** Start-up failure: `message` is one line naming each bad variable, never its value. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Parses an environment object once. Pass `process.env` from main.ts and worker.ts only. */
export function parseConfig(env: Record<string, string | undefined>): Config {
  return parseWith(apiConfigSchema, env);
}

/**
 * The worker's environment (W05-4 Q5a): `WORKER_DATABASE_URL` logs in as `kizuna_worker`, not the
 * API's role, so the worker never reads `DATABASE_URL`. No PORT or HOST: it serves nothing.
 */
export const workerConfigSchema = configSchema
  .pick({ NODE_ENV: true, LOG_LEVEL: true, LOG_HASH_KEY: true })
  .extend({ WORKER_DATABASE_URL: z.string().min(1, 'is required') });
export type WorkerConfig = z.infer<typeof workerConfigSchema>;

/** Parses the worker's environment (`worker.js` without `--migrate-jobs`). */
export function parseWorkerConfig(env: Record<string, string | undefined>): WorkerConfig {
  return parseWith(workerConfigSchema, env);
}

/** The migrate step's environment: only `DATABASE_URL`, which there is the owner's connection. */
export const migrateConfigSchema = configSchema.pick({ DATABASE_URL: true });
export type MigrateConfig = z.infer<typeof migrateConfigSchema>;

/** Parses the environment of `worker.js --migrate-jobs` (W05-4 Q4a). */
export function parseMigrateConfig(env: Record<string, string | undefined>): MigrateConfig {
  return parseWith(migrateConfigSchema, env);
}

function parseWith<S extends z.ZodType>(
  schema: S,
  env: Record<string, string | undefined>,
): z.infer<S> {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const parts = result.error.issues.map((issue) => {
    const name = String(issue.path[0] ?? 'environment');
    const missing = env[name] === undefined && issue.code !== 'custom';
    return `${name} ${missing ? 'is required' : issue.message.replace(/^Invalid input: /, '')}`;
  });
  throw new ConfigError(`Invalid configuration: ${parts.join('; ')}`);
}
