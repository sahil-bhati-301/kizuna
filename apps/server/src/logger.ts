import { createHmac } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import pino, { type DestinationStream } from 'pino';
import type { Config } from './config.js';

/** Q1a: HMAC-SHA256 keyed by LOG_HASH_KEY, first 16 hex characters. Stable per user, not reversible. */
export function hashUserId(key: string, userId: string): string {
  return createHmac('sha256', key).update(userId).digest('hex').slice(0, 16);
}

export type AppLogger = FastifyBaseLogger;

/** Pino JSON logger. `destination` is for tests; production writes to stdout. */
export function createLogger(
  config: Pick<Config, 'LOG_LEVEL' | 'NODE_ENV'>,
  destination?: DestinationStream,
): AppLogger {
  const options = {
    level: config.LOG_LEVEL,
    base: { service: 'kizuna' },
    // The DB URL and key never reach a log line, even by mistake.
    redact: ['*.DATABASE_URL', '*.LOG_HASH_KEY', 'req.headers.authorization', 'req.headers.cookie'],
  };
  return destination ? pino(options, destination) : pino(options);
}
