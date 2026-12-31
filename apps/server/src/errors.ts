import { PROBLEM_CONTENT_TYPE, type FieldError, type Problem } from '@kizuna/contracts';
import {
  ConflictError,
  ForbiddenError,
  GoneError,
  NotFoundError,
  ValidationError,
  isAppError,
  AppError,
} from '@kizuna/kernel';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import { UnauthenticatedError } from './ctx.js';

/** 503: a dependency (the database) is not available. */
export class UnavailableError extends AppError {
  readonly code = 'UNAVAILABLE';
  override readonly name = 'UnavailableError';
}

const TITLES: Record<number, string> = {
  400: 'Bad request',
  401: 'Unauthenticated',
  403: 'Forbidden',
  404: 'Not found',
  405: 'Method not allowed',
  409: 'Conflict',
  410: 'Gone',
  413: 'Payload too large',
  415: 'Unsupported media type',
  422: 'Unprocessable',
  429: 'Too many requests',
  500: 'Internal server error',
  503: 'Service unavailable',
};
const PROBLEM_BASE = 'https://kizuna.example/problems';
const UNAVAILABLE_DETAIL = 'A required service is unavailable.';
const CLIENT_ERROR_DETAIL = 'The request could not be processed.';
const GENERIC_DETAIL = 'An unexpected error occurred.';

export interface MappedProblem {
  readonly status: number;
  readonly slug: string;
  readonly detail: string;
  readonly errors?: FieldError[];
  /** True for errors that are bugs: logged at error level, detail withheld. */
  readonly unexpected: boolean;
}

function fieldErrors(error: FastifyError & { validation: readonly unknown[] }): FieldError[] {
  const context = (error as { validationContext?: string }).validationContext ?? 'request';
  return (error.validation as { instancePath?: string; message?: string }[]).map((v) => {
    const rest = (v.instancePath ?? '').split('/').filter(Boolean).join('.');
    return { path: rest ? `${context}.${rest}` : context, message: v.message ?? 'Invalid value' };
  });
}

/** Pure mapping from any thrown value to the problem it becomes. */
export function mapError(error: unknown): MappedProblem {
  if (hasZodFastifySchemaValidationErrors(error)) {
    return {
      status: 400,
      slug: 'validation',
      detail: 'The request is invalid.',
      errors: fieldErrors(error as never),
      unexpected: false,
    };
  }
  const known: [new (...a: never[]) => AppError, number, string][] = [
    [ValidationError, 400, 'validation'],
    [UnauthenticatedError, 401, 'unauthenticated'],
    [ForbiddenError, 403, 'forbidden'],
    [NotFoundError, 404, 'not-found'],
    [ConflictError, 409, 'conflict'],
    [GoneError, 410, 'gone'],
    [UnavailableError, 503, 'unavailable'],
  ];
  for (const [Type, status, slug] of known) {
    if (error instanceof Type) {
      // 5xx never carries the error's own message: it can hold hosts, SQL or paths.
      const detail = status >= 500 ? UNAVAILABLE_DETAIL : (error as AppError).message;
      const field = (error as AppError).details?.field;
      const errors =
        status === 400 && typeof field === 'string'
          ? [{ path: `body.${field}`, message: (error as AppError).message }]
          : undefined;
      return { status, slug, detail, ...(errors ? { errors } : {}), unexpected: false };
    }
  }
  // Fastify's own 4xx (bad JSON, wrong content type, payload too large): safe to explain.
  const statusCode = (error as { statusCode?: unknown } | null)?.statusCode;
  if (
    !isAppError(error) &&
    typeof statusCode === 'number' &&
    statusCode >= 400 &&
    statusCode < 500 &&
    error instanceof Error
  ) {
    // Only Fastify's own errors (FST_ code) have messages written for clients.
    const code = (error as { code?: unknown }).code;
    const own = typeof code === 'string' && code.startsWith('FST_');
    return {
      status: statusCode,
      slug: (TITLES[statusCode] ?? 'client-error').toLowerCase().replace(/\s+/g, '-'),
      detail: own ? error.message : CLIENT_ERROR_DETAIL,
      unexpected: false,
    };
  }
  return { status: 500, slug: 'internal', detail: GENERIC_DETAIL, unexpected: true };
}

export function toProblem(mapped: MappedProblem, requestId: string, instance: string): Problem {
  return {
    type: `${PROBLEM_BASE}/${mapped.slug}`,
    title: TITLES[mapped.status] ?? 'Error',
    status: mapped.status,
    detail: mapped.detail,
    instance,
    requestId,
    ...(mapped.errors ? { errors: mapped.errors } : {}),
  };
}

export function sendProblem(reply: FastifyReply, request: FastifyRequest, mapped: MappedProblem) {
  const problem = toProblem(mapped, request.ctx?.requestId ?? request.id, request.url);
  return reply
    .code(mapped.status)
    .header('x-request-id', problem.requestId)
    .type(PROBLEM_CONTENT_TYPE)
    .send(JSON.stringify(problem));
}

/** Fastify error handler: every error becomes problem+json; unknown errors are logged, not leaked. */
export function errorHandler(error: unknown, request: FastifyRequest, reply: FastifyReply) {
  const mapped = mapError(error);
  if (mapped.unexpected) request.log.error({ err: error }, 'unhandled error');
  else if (mapped.status >= 500) request.log.warn({ err: error }, 'request failed');
  return sendProblem(reply, request, mapped);
}

export function notFoundHandler(request: FastifyRequest, reply: FastifyReply) {
  return sendProblem(reply, request, {
    status: 404,
    slug: 'not-found',
    detail: `No route for ${request.method} ${request.url.split('?')[0]}.`,
    unexpected: false,
  });
}
