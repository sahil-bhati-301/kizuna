import { routes as contractRoutes, type Route } from '@kizuna/contracts';
import type { ReleaseIndex } from '@kizuna/content';
import type { Clock } from '@kizuna/kernel';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Pool } from 'pg';
import type { Config } from './config.js';
import { createRequestCtx, resolveRequestId } from './ctx.js';
import { errorHandler, notFoundHandler } from './errors.js';
import type { AppLogger } from './logger.js';
import {
  assertRoutesMatchTable,
  createHandlers,
  routeKey,
  toFastifyPath,
  type RouteHandler,
} from './routes.js';

export interface AppDeps {
  readonly config: Pick<Config, 'LOG_HASH_KEY'>;
  readonly clock: Clock;
  readonly newId: () => string;
  readonly logger: AppLogger;
  readonly pool: Pool;
  /** Returns the content index once loaded. Default: never loaded (`/ready` answers 503). */
  readonly content?: () => ReleaseIndex | undefined;
  /** Tests only: a different table or handler set. Defaults to the contracts table. */
  readonly routes?: readonly Route[];
  readonly handlers?: Record<string, RouteHandler>;
}

export interface BuiltApp {
  readonly app: FastifyInstance;
  /** `method path` of every route Fastify registered (HEAD and the 404 handler excluded). */
  readonly registered: ReadonlySet<string>;
}

/** The composition root of the HTTP API: no environment reads, everything arrives in `deps`. */
export function buildApp(deps: AppDeps): BuiltApp {
  const table: readonly Route[] = deps.routes ?? contractRoutes;
  const handlers =
    deps.handlers ??
    createHandlers({
      pool: deps.pool,
      logger: deps.logger,
      content: deps.content ?? (() => undefined),
    });

  const app = Fastify({
    loggerInstance: deps.logger,
    genReqId: (req) => resolveRequestId(req.headers['x-request-id'], deps.newId),
    requestIdHeader: false,
    requestIdLogLabel: 'requestId',
    exposeHeadRoutes: false,
    // Fastify's completion line uses the logger bound at request start, before the user is known.
    // We log our own in onResponse so it carries userHash once auth has set a user.
    disableRequestLogging: true,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  const registered = new Set<string>();
  app.addHook('onRoute', (opts) => {
    for (const method of [opts.method].flat()) registered.add(routeKey(method, opts.url));
  });

  app.decorateRequest('ctx');
  app.addHook('onRequest', async (request, reply) => {
    request.ctx = createRequestCtx(request.id, deps.clock);
    void reply.header('x-request-id', request.ctx.requestId);
  });

  app.addHook('onResponse', async (request, reply) => {
    request.log.info(
      { res: { statusCode: reply.statusCode }, responseTime: reply.elapsedTime },
      'request completed',
    );
  });

  const typed = app.withTypeProvider<ZodTypeProvider>();
  for (const route of table) {
    const handler = handlers[route.operationId];
    if (!handler) throw new Error(`No handler for route ${route.operationId}`);
    typed.route({
      method: route.method.toUpperCase() as Uppercase<Route['method']>,
      url: toFastifyPath(route.path),
      schema: {
        summary: route.summary,
        ...(route.params ? { params: route.params } : {}),
        ...(route.query ? { querystring: route.query } : {}),
        ...(route.headers ? { headers: route.headers } : {}),
        ...(route.body ? { body: route.body } : {}),
        response: { [route.successStatus]: route.response },
      },
      handler: handler as never,
    });
  }
  return { app, registered };
}

export { assertRoutesMatchTable };
