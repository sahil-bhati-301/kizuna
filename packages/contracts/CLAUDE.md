# contracts: rules for Claude

The one place where API routes and domain event schemas are defined (arch §2.3, §7.3). The browser imports it, so no server code, no I/O, no Node built-ins in `src/`.

## Public API (import from `@kizuna/contracts` only; `src/index.ts` is the single entry)
- Routes: `Route` (data: `operationId`, `method`, `path`, `params`/`query`/`headers`/`body`/`response` Zod schemas, `successStatus`), `routes` table, `healthRoute`, `readyRoute`, `getMeRoute` (`GET /v1/me`), `updateSettingsRoute` (`PATCH /v1/me/settings`, partial body), `startSessionRoute` (`POST /v1/sessions`, `Idempotency-Key` header) and `getSessionRoute` (`GET /v1/sessions/{id}`; both in `src/routes/sessions.ts`, W08-3), `submitAnswersRoute` and `completeSessionRoute` (`POST /v1/sessions/{id}/answers` and `/complete`, W08-6), `getContentReleaseRoute` (`GET /v1/content/release`, `src/routes/content.ts`, W10-4), `itemActionRoute` (`POST /v1/items/{type}/{id}/actions`, `src/routes/items.ts`, W10-6: only `known` for a kanji so far; others with W13-3) ( `src/routes/me.ts`; `Route` type in `route.ts`).
- Errors: `problemSchema` (RFC 9457 plus `requestId`, optional `errors`), `PROBLEM_CONTENT_TYPE`.
- Pagination: `cursorQuerySchema`, `pageSchema(item)`, `idempotencyKeyHeaderSchema`.
- Events: `eventEnvelopeSchema`, `eventRegistry` (type to payload schema), `parseEvent(raw)` throwing `EventParseError` (`reason`: invalid_envelope, unknown_type, invalid_payload). Defined: `UserDeleted`, `UserRegistered` (W06-1: `{ userId, method: 'magic_link' | 'google' }`), `SettingsChanged` (W06-5: `{ userId, changed: string[] }`), `ReviewRecorded` (W07-2: one per newly saved answer) and `TraceStageChanged` (W07-2: `from`, `to`), `TestPing` (W05-4 tests only).
- Exercises (W08-2, `src/exercises/`): `exerciseSpecSchema` (E1 and E5 as choice or typed, E4 typed), `answerKeySchema` (equal to `AnswerKey` of `drills/grading`, tested in drills), `lessonCardSchema`, `wordCardSchema` (W10-7: the card of a word, new or taught again; `sessionItemSchema.wordCard` is optional, and an item has at most one card; `sessionItemSchema.lesson`, W10-1: the lesson place of a new kanji, optional; `sessionItemSchema.recall`, W11-1: the chance of a right answer at planning time, null for a new item, absent in older sessions; `sessionItemSchema.graduated`, W11-2: whether a repeat is only practice, absent in older sessions), `EXERCISE_SPEC_VERSION`. An E5 prompt may carry a `reading`; it is optional, so the version stays 1 (W10-7). Strict objects: no learner data in a spec.
- OpenAPI and client: `buildOpenApiDocument()`, `createApiClient({ baseUrl, fetch? })` (openapi-fetch over the generated `paths`).

## Rules
- Depends only on `zod` (v4), `zod-openapi`, `openapi-fetch` and `@kizuna/kernel`. Never import another module (dependency-cruiser `contracts-imports-no-domain-module`).
- Add a route: append to `routes` in `src/routes/`, then run `pnpm --filter @kizuna/contracts openapi`. It rewrites `openapi.json` and `src/client/schema.ts`; commit both. Tests fail if they are stale. Never edit them by hand.
- Add an event: each producer WP adds its payload schema to `eventRegistry` with `schemaVersion: 1`. Changing a payload needs a new schemaVersion.
- Give shared schemas `.meta({ id })` so they become OpenAPI components.
- Everything new is re-exported from `src/index.ts`; `src/exports.test.ts` pins the runtime export list.

## How to test
- `pnpm verify:affected` from the repo root. Tests are `src/**/*.test.ts` (Vitest). The client type-level test uses `@ts-expect-error`, checked by `typecheck`.
