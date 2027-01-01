import { z } from 'zod';
import { idempotencyKeyHeaderSchema } from '../pagination/pagination.js';
import type { Route } from './route.js';

// What a learner does to one kanji or word outside its questions (web.md §7.3). So far only "I already
// know this" for a kanji (W10-6); suspend, reset and the others come with W13-3.

export const itemActionBodySchema = z
  .object({
    /** `known`: the learner knows it already. No lesson; the app asks once, in about two weeks. */
    action: z.enum(['known']),
  })
  .meta({ id: 'ItemAction' });

export const itemActionResponseSchema = z
  .object({ status: z.literal('known') })
  .meta({ id: 'ItemActionResult' });

export const itemActionRoute = {
  operationId: 'itemAction',
  method: 'post',
  path: '/v1/items/{type}/{id}/actions',
  summary:
    'Skip the lesson of a kanji the learner knows; a repeat gives the same answer. 409 once it was started in a lesson',
  // `id`: the kanji itself. A few take two UTF-16 units.
  params: z.object({ type: z.enum(['kanji']), id: z.string().min(1).max(4) }),
  headers: idempotencyKeyHeaderSchema,
  body: itemActionBodySchema,
  response: itemActionResponseSchema,
  successStatus: 200,
  errorStatuses: [400, 401, 404, 409, 503],
} as const satisfies Route;
