import { z } from 'zod';
import { problemSchema } from '../problem/problem.js';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** A route as data. W05-2 registers the same table with Fastify; the OpenAPI document is built from it. */
export interface Route {
  readonly operationId: string;
  readonly method: HttpMethod;
  /** OpenAPI path template, e.g. `/v1/things/{id}`. */
  readonly path: string;
  readonly summary: string;
  readonly params?: z.ZodObject;
  readonly query?: z.ZodObject;
  readonly headers?: z.ZodObject;
  readonly body?: z.ZodType;
  readonly response: z.ZodType;
  readonly successStatus: number;
  /** Further statuses documented as problem+json in OpenAPI (not validated by the server). */
  readonly errorStatuses?: readonly number[];
}

export const healthResponseSchema = z.object({ status: z.literal('ok') }).meta({ id: 'Health' });
export const readyResponseSchema = z
  .object({
    status: z.enum(['ready', 'not_ready']),
    checks: z.record(z.string(), z.enum(['up', 'down'])),
    /** The content release the process serves (W05-5). */
    release: z.object({ semver: z.string() }),
  })
  .meta({ id: 'Ready' });

export const healthRoute = {
  operationId: 'getHealth',
  method: 'get',
  path: '/health',
  summary: 'Liveness probe',
  response: healthResponseSchema,
  successStatus: 200,
} as const satisfies Route;

export const readyRoute = {
  operationId: 'getReady',
  method: 'get',
  path: '/ready',
  summary: 'Readiness probe',
  response: readyResponseSchema,
  successStatus: 200,
  // 503 is a problem+json body, never the ready body, so it has no `release`.
  errorStatuses: [503],
} as const satisfies Route;

export const routes = [healthRoute, readyRoute] as const satisfies readonly Route[];

/** Schema every route may return on failure, served as application/problem+json. */
export const errorSchema = problemSchema;
