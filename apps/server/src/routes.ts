import { healthRoute, readyRoute, type Route } from '@kizuna/contracts';
import type { ReleaseIndex } from '@kizuna/content';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { UnavailableError } from './errors.js';
import type { AppLogger } from './logger.js';

export type RouteHandler = (request: FastifyRequest, reply: FastifyReply) => unknown;

export interface HandlerDeps {
  readonly pool: Pool;
  readonly logger: AppLogger;
  /** The loaded content index, or undefined until start-up has loaded it (W05-5). */
  readonly content: () => ReleaseIndex | undefined;
}

/**
 * Handlers by operationId. A route in the contracts table with no handler here stops start-up;
 * feature WPs add their entries next to their routes.
 */
export function createHandlers(deps: HandlerDeps): Record<string, RouteHandler> {
  return {
    [healthRoute.operationId]: () => ({ status: 'ok' }),
    [readyRoute.operationId]: async (request) => {
      try {
        // Through the app role (the pool's login), so it proves the credentials work too.
        await deps.pool.query('select 1');
      } catch (cause) {
        request.log.warn({ err: cause }, 'readiness check failed');
        throw new UnavailableError('The database is not reachable.', { cause });
      }
      const index = deps.content();
      if (!index) throw new UnavailableError('The content release is not loaded yet.');
      return {
        status: 'ready',
        checks: { db: 'up', content: 'up' },
        release: { semver: index.semver },
      };
    },
  };
}

/** `/v1/things/{id}` becomes `/v1/things/:id`. */
export function toFastifyPath(openApiPath: string): string {
  return openApiPath.replace(/\{([^}]+)\}/g, ':$1');
}

export function routeKey(method: string, path: string): string {
  return `${method.toLowerCase()} ${path}`;
}

export function tableKeys(table: readonly Route[]): Set<string> {
  return new Set(table.map((r) => routeKey(r.method, toFastifyPath(r.path))));
}

/** Throws unless the registered routes and the table are the same set (both directions). */
export function assertRoutesMatchTable(registered: ReadonlySet<string>, table: readonly Route[]) {
  const expected = tableKeys(table);
  const missing = [...expected].filter((k) => !registered.has(k));
  const extra = [...registered].filter((k) => !expected.has(k));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `Route table mismatch: not registered [${missing.join(', ')}]; not in table [${extra.join(', ')}]`,
    );
  }
}
