import { getMe, updateSettings, type SettingsRecord } from '@kizuna/account';
import {
  getMeRoute,
  healthRoute,
  readyRoute,
  updateSettingsRoute,
  type Route,
} from '@kizuna/contracts';
import { runCommand, withUserTx, type Dispatcher } from '@kizuna/kernel/db';
import type { Clock } from '@kizuna/kernel';
import type { ReleaseIndex } from '@kizuna/content';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { requireUser } from './ctx.js';
import { UnavailableError } from './errors.js';
import { toKernelLogger, type AppLogger } from './logger.js';

export type RouteHandler = (request: FastifyRequest, reply: FastifyReply) => unknown;

export interface HandlerDeps {
  readonly pool: Pool;
  readonly logger: AppLogger;
  /** The loaded content index, or undefined until start-up has loaded it (W05-5). */
  readonly content: () => ReleaseIndex | undefined;
  readonly clock: Clock;
  readonly newId: () => string;
  /** Post-commit in-process dispatch for commands (no handlers until a consumer exists). */
  readonly dispatcher: Dispatcher;
}

const settingsBody = (s: SettingsRecord) => ({
  dailyGoal: s.dailyGoal,
  desiredRetention: s.desiredRetention,
  newPerDayMax: s.newPerDayMax,
  track: s.track,
  reminders: { ...s.reminders },
  ui: { ...s.ui },
});

/**
 * Handlers by operationId. A route in the contracts table with no handler here stops start-up;
 * feature WPs add their entries next to their routes.
 */
export function createHandlers(deps: HandlerDeps): Record<string, RouteHandler> {
  return {
    [healthRoute.operationId]: () => ({ status: 'ok' }),
    [getMeRoute.operationId]: async (request) => {
      const ctx = requireUser(request.ctx);
      const index = deps.content();
      if (!index) throw new UnavailableError('The content release is not loaded yet.');
      const me = await withUserTx(deps.pool, ctx, (tx) => getMe(tx));
      return {
        user: me.user,
        settings: settingsBody(me.settings),
        entitlements: [...ctx.entitlements],
        onboarded: me.settings.onboardedAt !== null,
        release: { semver: index.semver },
      };
    },
    [updateSettingsRoute.operationId]: async (request) => {
      const ctx = requireUser(request.ctx);
      const body = request.body as Record<string, unknown>;
      const eventDeps = { newId: deps.newId, clock: deps.clock };
      const result = await runCommand(
        { pool: deps.pool, dispatcher: deps.dispatcher, logger: toKernelLogger(deps.logger) },
        ctx,
        async (tx, emit) => {
          const r = await updateSettings(tx, eventDeps, body);
          if (r.event) await emit(r.event);
          return r;
        },
      );
      return {
        user: result.user,
        settings: settingsBody(result.settings),
        onboarded: result.settings.onboardedAt !== null,
        pendingSchedule: result.pendingSchedule
          ? {
              effectiveFrom: result.pendingSchedule.effectiveFrom.toISOString(),
              timezone: result.pendingSchedule.timezone,
              dayStartHour: result.pendingSchedule.dayStartHour,
            }
          : null,
      };
    },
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
