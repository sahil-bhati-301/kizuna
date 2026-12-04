import type { z } from 'zod';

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
