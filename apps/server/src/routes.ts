import { getMe, getStudySettings, updateSettings, type SettingsRecord } from '@kizuna/account';
import {
  completeSessionRoute,
  getContentReleaseRoute,
  getMeRoute,
  getSessionRoute,
  healthRoute,
  itemActionRoute,
  readyRoute,
  startSessionRoute,
  type startSessionBodySchema,
  type submitAnswersBodySchema,
  submitAnswersRoute,
  updateSettingsRoute,
  type Route,
} from '@kizuna/contracts';
import {
  completeSession,
  getSession,
  markKnown,
  startSession,
  submitAnswers,
  type SessionView,
} from '@kizuna/drills';
import { runCommand, withUserTx, type Dispatcher } from '@kizuna/kernel/db';
import type { Clock } from '@kizuna/kernel';
import type { ReleaseIndex } from '@kizuna/content';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { z } from 'zod';
import { requireUser } from './ctx.js';
import { UnavailableError } from './errors.js';
import { toKernelLogger, type AppLogger } from './logger.js';

export type RouteHandler = (request: FastifyRequest, reply: FastifyReply) => unknown;

export interface HandlerDeps {
  readonly pool: Pool;
  readonly logger: AppLogger;
  /** The loaded content index, or undefined until start-up has loaded it (W05-5). */
  readonly content: () => ReleaseIndex | undefined;
  /** The address of a release's file index, or null when its files are not published (W10-4). */
  readonly contentIndexUrl: (semver: string) => Promise<string | null>;
  readonly clock: Clock;
  readonly newId: () => string;
  /** An unsigned 32-bit random number: the seed of a new session's plan. */
  readonly newSeed: () => number;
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

const sessionBody = (s: SessionView) => ({
  id: s.id,
  mode: s.mode,
  status: s.status,
  startedAt: s.startedAt.toISOString(),
  completedAt: s.completedAt?.toISOString() ?? null,
  // Without the trace IDs: they are the server's own.
  items: s.items.map(
    ({
      itemType,
      itemId,
      facet,
      reason,
      recall,
      graduated,
      lessonCard,
      lesson,
      wordCard,
      exercises,
    }) => ({
      itemType,
      itemId,
      facet,
      reason,
      ...(recall !== undefined && { recall }),
      ...(graduated !== undefined && { graduated }),
      lessonCard,
      ...(lesson && { lesson }),
      ...(wordCard && { wordCard }),
      exercises,
    }),
  ),
  ...(s.order && { order: [...s.order] }),
  progress: Object.fromEntries(
    Object.entries(s.progress).map(([id, { answers, firstTryCorrect, correct }]) => [
      id,
      { answers, firstTryCorrect, correct },
    ]),
  ),
});

/**
 * Handlers by operationId. A route in the contracts table with no handler here stops start-up;
 * feature WPs add their entries next to their routes.
 */
export function createHandlers(deps: HandlerDeps): Record<string, RouteHandler> {
  const loadedContent = (): ReleaseIndex => {
    const index = deps.content();
    if (!index) throw new UnavailableError('The content release is not loaded yet.');
    return index;
  };
  const command = {
    pool: deps.pool,
    dispatcher: deps.dispatcher,
    logger: toKernelLogger(deps.logger),
  };
  return {
    [healthRoute.operationId]: () => ({ status: 'ok' }),
    [getMeRoute.operationId]: async (request) => {
      const ctx = requireUser(request.ctx);
      const index = loadedContent();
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
      const result = await runCommand(command, ctx, async (tx, emit) => {
        const r = await updateSettings(tx, eventDeps, body);
        if (r.event) await emit(r.event);
        return r;
      });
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
    [startSessionRoute.operationId]: async (request) => {
      const ctx = requireUser(request.ctx);
      const content = loadedContent();
      const body = request.body as z.infer<typeof startSessionBodySchema>;
      // Checked by the route's header schema.
      const idempotencyKey = request.headers['idempotency-key'] as string;
      const result = await runCommand(command, ctx, async (tx) =>
        startSession(tx, { ...deps, content }, await getStudySettings(tx), {
          ...body,
          idempotencyKey,
        }),
      );
      return {
        session: result.session && sessionBody(result.session),
        nextReviewAt: result.nextReviewAt?.toISOString() ?? null,
      };
    },
    [getSessionRoute.operationId]: async (request) => {
      const ctx = requireUser(request.ctx);
      const { id } = request.params as { id: string };
      const now = deps.clock.now();
      return sessionBody(await withUserTx(deps.pool, ctx, (tx) => getSession(tx, now, id)));
    },
    [submitAnswersRoute.operationId]: async (request) => {
      const ctx = requireUser(request.ctx);
      const { id } = request.params as { id: string };
      const body = request.body as z.infer<typeof submitAnswersBodySchema>;
      const answers = body.answers.map((a) => ({ ...a, occurredAt: new Date(a.occurredAt) }));
      const { outcomes } = await runCommand(command, ctx, async (tx, emit) => {
        const learner = { userId: ctx.userId, ...(await getStudySettings(tx)) };
        const r = await submitAnswers(tx, deps, learner, id, answers);
        for (const event of r.events) await emit(event);
        return r;
      });
      return {
        answers: outcomes.map((o) =>
          o.status === 'rejected' ? o : { ...o, reviewAt: o.reviewAt.toISOString() },
        ),
      };
    },
    [completeSessionRoute.operationId]: async (request) => {
      const ctx = requireUser(request.ctx);
      const { id } = request.params as { id: string };
      const { completedAt, summary } = await runCommand(command, ctx, async (tx, emit) => {
        const learner = { userId: ctx.userId, ...(await getStudySettings(tx)) };
        const r = await completeSession(tx, deps, learner, id);
        if (r.event) await emit(r.event);
        return r;
      });
      return { completedAt: completedAt.toISOString(), summary };
    },
    [itemActionRoute.operationId]: async (request) => {
      const ctx = requireUser(request.ctx);
      const content = loadedContent();
      const { id } = request.params as { id: string };
      // The Idempotency-Key needs no storing: a second request finds the trace of the first.
      await runCommand(command, ctx, async (tx) => {
        const learner = { userId: ctx.userId, ...(await getStudySettings(tx)) };
        await markKnown(tx, { ...deps, content }, learner, id);
      });
      return { status: 'known' };
    },
    [getContentReleaseRoute.operationId]: async (request) => {
      requireUser(request.ctx);
      const { semver } = loadedContent();
      const indexUrl = await deps.contentIndexUrl(semver);
      if (indexUrl === null)
        throw new UnavailableError('The files of the content release are not published.');
      return { semver, indexUrl };
    },
    [readyRoute.operationId]: async (request) => {
      try {
        // Through the app role (the pool's login), so it proves the credentials work too.
        await deps.pool.query('select 1');
      } catch (cause) {
        request.log.warn({ err: cause }, 'readiness check failed');
        throw new UnavailableError('The database is not reachable.', { cause });
      }
      const index = loadedContent();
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
