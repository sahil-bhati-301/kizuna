import { z } from 'zod';
import { problemSchema } from '../problem/problem.js';
import { getContentReleaseRoute } from './content.js';
import { itemActionRoute } from './items.js';
import { getMeRoute, updateSettingsRoute } from './me.js';
import type { Route } from './route.js';
import {
  completeSessionRoute,
  getSessionRoute,
  startSessionRoute,
  submitAnswersRoute,
} from './sessions.js';

export type { HttpMethod, Route } from './route.js';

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

export const routes = [
  healthRoute,
  readyRoute,
  getMeRoute,
  updateSettingsRoute,
  startSessionRoute,
  getSessionRoute,
  submitAnswersRoute,
  completeSessionRoute,
  itemActionRoute,
  getContentReleaseRoute,
] as const satisfies readonly Route[];

/** Schema every route may return on failure, served as application/problem+json. */
export const errorSchema = problemSchema;
