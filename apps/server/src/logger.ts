import { createHmac } from 'node:crypto';
import type { Logger } from '@kizuna/kernel';
import type { FastifyBaseLogger } from 'fastify';
import pino, { type DestinationStream } from 'pino';
import type { Config, WorkerConfig } from './config.js';

/** Config fields holding a secret: database URLs (with their passwords) and the hash key. */
type SecretConfig = Partial<
  Pick<
    Config,
    | 'DATABASE_URL'
    | 'LOG_HASH_KEY'
    | 'AUTH_DATABASE_URL'
    | 'AUTH_SECRET'
    | 'GOOGLE_CLIENT_SECRET'
    | 'RESEND_API_KEY'
  > &
    Pick<WorkerConfig, 'WORKER_DATABASE_URL'>
>;

/** Q1a: HMAC-SHA256 keyed by LOG_HASH_KEY, first 16 hex characters. Stable per user, not reversible. */
export function hashUserId(key: string, userId: string): string {
  return createHmac('sha256', key).update(userId).digest('hex').slice(0, 16);
}

/** Secrets that must never appear in a log line: the DB URLs, their passwords and the hash key. */
function secretsOf(config: SecretConfig): string[] {
  const out: string[] = [];
  for (const key of [
    config.LOG_HASH_KEY,
    config.AUTH_SECRET,
    config.GOOGLE_CLIENT_SECRET,
    config.RESEND_API_KEY,
  ]) {
    if (key) out.push(key);
  }
  for (const dbUrl of [config.DATABASE_URL, config.WORKER_DATABASE_URL, config.AUTH_DATABASE_URL]) {
    if (!dbUrl) continue;
    out.push(dbUrl);
    try {
      const url = new URL(dbUrl);
      if (url.password) out.push(url.password, decodeURIComponent(url.password));
    } catch {
      // Not a URL: the whole string is already listed.
    }
  }
  return [...new Set(out)].sort((a, b) => b.length - a.length);
}

/** Replaces every secret in a serialised error (message, stack, causes) with [redacted]. */
function createScrubber(secrets: string[]): <T>(value: T) => T {
  if (secrets.length === 0) return (value) => value;
  const escaped = secrets.map((s) => JSON.stringify(s).slice(1, -1));
  return (value) => {
    let text = JSON.stringify(value);
    for (const s of escaped) text = text.split(s).join('[redacted]');
    return JSON.parse(text);
  };
}

export type AppLogger = FastifyBaseLogger;

/** Pino JSON logger. `destination` is for tests; production writes to stdout. */
export function createLogger(
  config: Pick<Config, 'LOG_LEVEL' | 'NODE_ENV'> & SecretConfig,
  destination?: DestinationStream,
): AppLogger {
  const scrub = createScrubber(secretsOf(config));
  const options = {
    serializers: { err: (err: unknown) => scrub(pino.stdSerializers.err(err as Error)) },
    level: config.LOG_LEVEL,
    base: { service: 'kizuna' },
    // The DB URLs and key never reach a log line, even by mistake.
    redact: [
      '*.DATABASE_URL',
      '*.WORKER_DATABASE_URL',
      '*.LOG_HASH_KEY',
      '*.AUTH_DATABASE_URL',
      '*.AUTH_SECRET',
      '*.GOOGLE_CLIENT_SECRET',
      '*.RESEND_API_KEY',
      'req.headers.authorization',
      'req.headers.cookie',
    ],
  };
  return destination ? pino(options, destination) : pino(options);
}

/** The kernel `Logger` shape (message first) over pino (fields first), for kernel code such as the event worker. */
export function toKernelLogger(log: AppLogger): Logger {
  return {
    debug: (msg, fields) => log.debug(fields ?? {}, msg),
    info: (msg, fields) => log.info(fields ?? {}, msg),
    warn: (msg, fields) => log.warn(fields ?? {}, msg),
    error: (msg, fields) => log.error(fields ?? {}, msg),
    child: (bindings) => toKernelLogger(log.child(bindings)),
  };
}
