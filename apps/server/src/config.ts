import { z } from 'zod';

const logLevels = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** Environment of the API and worker. The only place the variable names are listed. */
export const configSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1, 'is required'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(logLevels).default('info'),
  /** HMAC key for hashing user IDs in logs (Q1a). Never logged. */
  LOG_HASH_KEY: z.string().min(16, 'must be at least 16 characters'),
});
export type Config = z.infer<typeof configSchema>;

/** Start-up failure: `message` is one line naming each bad variable, never its value. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Parses an environment object once. Pass `process.env` from main.ts and worker.ts only. */
export function parseConfig(env: Record<string, string | undefined>): Config {
  return parseWith(configSchema, env);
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
    const missing = env[name] === undefined;
    return `${name} ${missing ? 'is required' : issue.message.replace(/^Invalid input: /, '')}`;
  });
  throw new ConfigError(`Invalid configuration: ${parts.join('; ')}`);
}
