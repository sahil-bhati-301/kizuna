import { AppError, type Clock } from '@kizuna/kernel';
import type { FastifyRequest } from 'fastify';
import { hashUserId } from './logger.js';

/** Request context (account §7.4). Anonymous until W06 auth fills `userId`. */
export interface RequestCtx {
  readonly userId: string | null;
  readonly entitlements: readonly string[];
  readonly tz: string;
  readonly now: Date;
  readonly requestId: string;
}

/** A context with a signed-in user: what `withUserTx` and user-scoped code need. */
export type UserCtx = RequestCtx & { readonly userId: string };

/** 401: the route needs a signed-in user and the request has none. */
export class UnauthenticatedError extends AppError {
  readonly code = 'UNAUTHENTICATED';
  override readonly name = 'UnauthenticatedError';
}

/** Typed seam for auth: narrows an anonymous ctx or throws. W06-1 fills `userId`. */
export function requireUser(ctx: RequestCtx): UserCtx {
  if (ctx.userId === null) throw new UnauthenticatedError('Authentication required');
  return ctx as UserCtx;
}

const REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

/** The incoming `x-request-id` if it is well formed, else a fresh UUIDv7. */
export function resolveRequestId(incoming: unknown, newId: () => string): string {
  return typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : newId();
}

export function anonymousCtx(requestId: string, now: Date): RequestCtx {
  return { userId: null, entitlements: [], tz: 'UTC', now, requestId };
}

export function createRequestCtx(requestId: string, clock: Clock): RequestCtx {
  return anonymousCtx(requestId, clock.now());
}

/**
 * Sets the user on a request (called by W06 auth). The request logger is rebound so every later
 * line carries only the hashed user ID (Q1a), never the raw one.
 */
export function setRequestUser(
  request: FastifyRequest,
  fields: { userId: string; entitlements?: readonly string[]; tz?: string },
  hashKey: string,
): void {
  request.ctx = {
    ...request.ctx,
    userId: fields.userId,
    entitlements: fields.entitlements ?? request.ctx.entitlements,
    tz: fields.tz ?? request.ctx.tz,
  };
  request.log = request.log.child({ userHash: hashUserId(hashKey, fields.userId) });
}

declare module 'fastify' {
  interface FastifyRequest {
    ctx: RequestCtx;
  }
}
