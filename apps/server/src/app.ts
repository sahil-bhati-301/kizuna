import { routes as contractRoutes, type Route } from '@kizuna/contracts';
import type { ReleaseIndex } from '@kizuna/content';
import type { Clock } from '@kizuna/kernel';
import { createDispatcher } from '@kizuna/kernel/db';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AuthService } from './auth/index.js';
import { createOriginCheck } from './auth/origin.js';
import { normalisePath } from './auth/path.js';
import type { Config } from './config.js';
import { contentIndexUrl, DEV_CONTENT, serveContentFiles } from './content-files.js';
import { createRequestCtx, resolveRequestId, setRequestUser } from './ctx.js';
import { errorHandler, notFoundHandler } from './errors.js';
import { createCryptoRng } from './ids.js';
import { toKernelLogger, type AppLogger } from './logger.js';
import {
  assertRoutesMatchTable,
  createHandlers,
  routeKey,
  toFastifyPath,
  type RouteHandler,
} from './routes.js';

export interface AppDeps {
  /**
   * `WEB_ORIGINS`: the only origins whose /v1 and /auth mutations pass (W06-1 AC5); none when
   * absent, so every mutation is refused. `TRUST_PROXY`: client IP from X-Forwarded-For (AC6).
   */
  readonly config: Pick<Config, 'LOG_HASH_KEY'> &
    Partial<
      Pick<
        Config,
        'WEB_ORIGINS' | 'TRUST_PROXY' | 'NODE_ENV' | 'CONTENT_BASE_URL' | 'CONTENT_FILES_DIR'
      >
    >;
  readonly clock: Clock;
  readonly newId: () => string;
  /** Seeds of new sessions (unsigned 32-bit). Default: node:crypto; tests inject their own. */
  readonly newSeed?: () => number;
  readonly logger: AppLogger;
  readonly pool: Pool;
  /** Returns the content index once loaded. Default: never loaded (`/ready` answers 503). */
  readonly content?: () => ReleaseIndex | undefined;
  /** Better Auth (W06-1), mounted under /auth/*. Without it every request is anonymous. */
  readonly auth?: AuthService;
  /**
   * Development and e2e only (W06-6): the messages the in-memory mailer holds, served at
   * `GET /dev/mailbox` so a test can read the magic link. Never passed in production.
   */
  readonly devMailbox?: () => readonly { to: string; subject: string; text: string }[];
  /** Tests only: a different table or handler set. Defaults to the contracts table. */
  readonly routes?: readonly Route[];
  readonly handlers?: Record<string, RouteHandler>;
}

export interface BuiltApp {
  readonly app: FastifyInstance;
  /** `method path` of every route Fastify registered (HEAD and the 404 handler excluded). */
  readonly registered: ReadonlySet<string>;
}

/** Better Auth's routes (W06-1); the public path is /api/auth/* through the web proxy. */
const AUTH_MOUNT = '/auth/*';
/** Test-only mailbox (W06-6); the public path is /api/dev/mailbox. */
const DEV_MAILBOX = '/dev/mailbox';

/** Node gives header names in lower case, whatever the table and the client write. */
const lowerCaseKeys = (headers: z.ZodObject): z.ZodObject =>
  z.object(
    Object.fromEntries(Object.entries(headers.shape).map(([name, s]) => [name.toLowerCase(), s])),
  );

/** The composition root of the HTTP API: no environment reads, everything arrives in `deps`. */
export function buildApp(deps: AppDeps): BuiltApp {
  const table: readonly Route[] = deps.routes ?? contractRoutes;
  const handlers =
    deps.handlers ??
    createHandlers({
      pool: deps.pool,
      logger: deps.logger,
      content: deps.content ?? (() => undefined),
      contentIndexUrl: (semver) => contentIndexUrl(deps.config, semver),
      clock: deps.clock,
      newId: deps.newId,
      newSeed: deps.newSeed ?? createCryptoRng().nextUint32,
      dispatcher: createDispatcher({
        pool: deps.pool,
        handlers: [],
        logger: toKernelLogger(deps.logger),
      }),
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
    // One hop: the client is the address our proxy appended (rightmost X-Forwarded-For entry),
    // not the leftmost one, which the client controls (W06-1 AC6).
    trustProxy: deps.config.TRUST_PROXY ? (_address: string, hop: number) => hop < 1 : false,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  const registered = new Set<string>();
  app.addHook('onRoute', (opts) => {
    // The /auth/* mount is Better Auth's, not a table route (W06-1 AC2).
    if ([AUTH_MOUNT, DEV_MAILBOX, DEV_CONTENT].includes(opts.url)) return;
    for (const method of [opts.method].flat()) registered.add(routeKey(method, opts.url));
  });

  app.decorateRequest('ctx');
  app.decorateRequest('apiPath', null);
  app.addHook('onRequest', async (request, reply) => {
    request.ctx = createRequestCtx(request.id, deps.clock);
    request.apiPath = normalisePath(request.url);
    void reply.header('x-request-id', request.ctx.requestId);
  });

  // CSRF (account §7.4): mutations to /v1/* and /auth/* only from WEB_ORIGINS (W06-1 AC5).
  app.addHook('onRequest', createOriginCheck(deps.config.WEB_ORIGINS ?? []));

  const auth = deps.auth;
  if (auth) {
    // A valid session cookie makes the request a user's: ctx.userId, ctx.tz, log userHash (AC4).
    app.addHook('onRequest', async (request, reply) => {
      if (!request.apiPath?.startsWith('/v1/')) return;
      const user = await auth.sessionUser(request, reply);
      if (user) setRequestUser(request, user, deps.config.LOG_HASH_KEY);
    });
    app.route({
      method: ['GET', 'POST'],
      url: AUTH_MOUNT,
      handler: (request, reply) => auth.handle(request, reply),
    });
  }

  const devMailbox = deps.devMailbox;
  if (devMailbox) {
    app.get<{ Querystring: { to?: string } }>(DEV_MAILBOX, async (request) => {
      const { to } = request.query;
      return { messages: devMailbox().filter((m) => to === undefined || m.to === to) };
    });
  }

  serveContentFiles(app, deps.config);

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
        ...(route.headers ? { headers: lowerCaseKeys(route.headers) } : {}),
        ...(route.body ? { body: route.body } : {}),
        response: { [route.successStatus]: route.response },
      },
      handler: handler as never,
    });
  }
  return { app, registered };
}

export { assertRoutesMatchTable };
