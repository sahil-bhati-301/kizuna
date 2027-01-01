# web: rules for Claude

Next.js App Router client for Kizuna (arch §7.1). May import only contracts, drills/grading, drills/session, content types and `@kizuna/ui` (dependency-cruiser `web-allow-list`).

## Layout (`src/`)
- `app/(marketing|auth|app)/`: routes. `(app)/layout.tsx` wraps `AuthGuard` and `AppFrame`; pages use `useSearchParams` only under `Suspense`.
- `features/auth` (sign-in form, guard, sign-out), `features/onboarding`, `features/home`, `features/session` (W08-4), `features/kanji` (strokes, parts, credits; W10-3), `features/frame`, `features/release`.
- `shared/api`: contracts client (`ApiProvider`, `useMe`, `useUpdateSettings`) and `auth.ts` (Better Auth calls under `/api/auth`, not in the route table). `shared/nav/next-path.ts`: `safeNext`, `signInUrl`, `browserTimezone`.
- Onboarding done = `onboarded` in `GET /v1/me` (`isOnboarded`); the server records it (W06-8).

## Study session (`features/session`, W08-4)
- `/study` and Home start a session (`StartSession`), `/study/[id]` runs it (`SessionView`) without the navigation bars.
- `session-machine.ts`: a pure reducer, `loading → lesson | answering (→ retrying) → feedback → … → summary`. Steps follow the session's `order`, each lesson card right before the first exercise of an item without answers. A new word's card (`wordCard` on one of its items, `word-card.tsx`, W10-7) comes right before that item's first exercise, only if no exercise of any item of the word has progress. For a word taught again (`RETEACH`, W10-5) only its `RETEACH` items count, and both cards then say "Let’s look at this again". Both are `lesson` steps; a session without `order` (before W09-2) goes item by item. A miss returns after five other exercises (`putBack` from `drills/session`, which `sim` uses too): a choice until right, a typed one once. The typed exercise of a missed choice waits for it and keeps its distance to it, or goes last. `reasonOf(step)` is `RELEARN` for a repeat, else the item's reason. New rules go here, or into `drills/session` if `sim` needs them too, with a test, not into components.
- An E5 prompt with a `reading` shows it under the word, inside the question heading (W10-7).
- Answers (W11-3): see "Kept answers" below. The summary waits until every answer to its session is saved.
- `attempt` counts tries within one showing (packages/drills/CLAUDE.md, W08-6): 2 for the second try in `retrying`, else 1, also when a question comes back. `repeat` says that the question was already answered in this session; the server decides whether it counts (W09-5).

### Decisions (W11-1)
- `retrying`: the first answer was `alt_valid`, so the same question is asked once more at once, with an empty field. Only one second try per showing; a question that comes back has its own.
- The first answer alone (`feedback.first`) decides whether the question returns and what counts for pacing. So after a right second try the feedback says "Right" and that the question comes back.
- `confirmed` for the first answer: "right" ends the second try, or turns its feedback, to right without a return; after that, verdicts on the second answer change nothing. "Wrong" changes nothing. `confirmed` for the second answer changes only `correct`.
- Pacing: `continued` after feedback calls `paceNext` with `pace.recent`, the verdicts on first showings as they stand then. It never runs after a card.

## Typing, help and "Why this?" (`features/session`, W11-2)
- `KanaField` is for readings only. It converts the text before the cursor, from its first Latin letter on, and keeps what follows. It leaves the text alone during a composition and after deleting; marking reads what stays Latin. Never set its value or cursor while a keyboard composes: that breaks the composition.
- It has its own undo and redo, because a browser forgets its steps when React changes the value.
- `HelpSheet`: its examples (`TYPING`) are typed by a test. While it is open, `paused` and `helpOpen` switch the keys behind it off: do the same for any new key. `useFocusOnMount` marks its element, so that the focus finds a place if the screen has changed behind the sheet.
- `why-this.tsx`: a sentence for each `reasonOf(step)`. A repeat is only practice if `item.graduated`, as in `isPractice` of `drills`. A new reason needs a sentence (the type demands it).
- A Japanese text in a sentence needs its own `lang="ja"` span, also in the live region (`ResultSentence`); a test walks all texts.

## Kept answers (`features/session`, W11-3)
- `AnswerKeeper` in `(app)/layout.tsx` gives every signed-in page `useAnswers()`: the learner's ID, the `store` and the `outbox`. Tests get it from `renderWithApi` (`userId`, `store`).
- `answer-store.ts`: one IndexedDB record per learner and session, changed in one transaction by pure functions, so that tabs never overwrite each other. The same functions run on a copy in memory, which is all there is without storage. Every method takes the learner's ID. Nothing rejects.
- `answer-outbox.ts`: stores, then sends at once; tries again after 1 to 30 s with the same key. `sync` (page opened, online, shown or hidden) also takes up what is in the store. A 401 stops the timer. A 404 is final only after `GET /v1/me` has shown the same learner (`useSendAnswers`).
- `repeat` is set when the answer is stored, because another tab may have answered the question.
- `resume-session.ts`: plays the kept answers again through `sessionReducer`. A new rule inside a session must live in the reducer, or a reload forgets it; its property test compares both. A server verdict is kept only if it changed the screen. What was answered on another device comes from `progress`.
- A finished session is deleted from the device. A newer session stops the offer of older ones. `SaveNotice` is on the session screen and in `StartSession`.
- Limits: a session with a skipped kanji may bring a repeat back a little earlier or later after a reload. Two open tabs do not follow each other until a reload.
- `shared/storage`: the one IndexedDB helper, also for `shared/content`.

## Lesson card (`features/session/lesson-card.tsx`, `features/kanji`, W10-3)
- The card is complete without the files. What comes from them may be late and must move nothing: `StrokeOrder` lies over the kanji (in a `relative` parent, a `size-40` square), the parts and credits come last, and the card fills the screen with "Continue" stuck to its bottom. Keep this when the new look arrives.
- `stroke-player.ts`: a pure reducer (`playing`, `stepping`, `finished`) with the times and the places of the numbers. `StrokeOrder` has the timer and the drawing. With reduced motion it opens finished with numbers, and "Play again" shows strokes one by one without drawing them.
- `directParts`: `depth` 1 in `ord` order, without the kanji itself. A slug such as `kvg:04eca-g2` is a shape without a character: its strokes are drawn in the whole kanji, from `detail.strokeGroups`. If that is not possible, no parts show. Names come from `useKanjiNames` (school kanji only, Q1 a).

- "I already know this" (W10-6) is only on a `NEW` kanji. `RunningSession` sends it (`useMarkKnown`) and dispatches `skipped` once the server has saved it; until then nothing else on the card works, the space bar included. The buttons are `aria-disabled`, not `disabled`, to keep the focus. After a reload the server leaves the kanji out.
- `parseStrokes` joins a part that KanjiVG draws in pieces (`kvg:part`) under the ID of its first piece, as the pipeline does (W10-6; 武).

## Kanji details (`shared/content`, W10-4)
- `useKanjiDetail(kanji)` gives `{ detail, loading, credits }`. `detail` is null on any failure and for a kanji that is no school kanji: show the screen without it. `detail.strokes` (SVG path data in writing order, in `STROKE_VIEW_BOX`) can be null on its own. Show `credits` wherever the data is shown.
- `library.ts` reads the index and the files; `store.ts` keeps their text in IndexedDB (`kizuna-content`) under the file's name, the index under its release. A new index removes files it does not name. Everything read, also from storage, passes `schemas.ts`; a wrong file also drops the kept index.
- Only path data is taken from the SVG files. Never put a file's SVG or HTML into the page.
- `/dev/kanji/<kanji>` shows the result, in development only (e2e/auth.spec.ts uses it). It stays, to look at any kanji without a session.

## Phones (W11-4)
- `pnpm dev:phone` (`scripts/dev-phone.mjs`) is `pnpm dev` with other settings: the address of this computer in `WEB_ORIGINS` and `DEV_PHONE_HOST` (read by `shared/config/env.ts`, ignored in production, feeds `allowedDevOrigins`). `pnpm dev` refuses changes from other addresses. Steps for the owner: docs/runbooks/devices.md. `/dev/mailbox` shows the sign-in links as buttons, in development only.
- Over plain HTTP in the home network the page is not secure: functions that need a secure page are missing there. Make IDs with `newId` (`shared/ids`), never with `crypto.randomUUID`. `e2e/phone.spec.ts` runs over such an address.
- A typed question is compact below 640 px: question, field and "Check" fit in 330 px, what an open keyboard leaves. Android makes the page smaller for the keyboard (`interactiveWidget`), an iPhone scrolls instead.
- Nothing scrolls sideways at 320 px; buttons are at least 44 px high. `fits` in `phone.spec.ts` checks it: call it for a new screen.

## How to test
- `pnpm verify:affected` (Vitest component tests with a stubbed `ApiProvider`; see `src/test-utils.tsx`).
- E2E (Docker needed): `E2E_CHROME_PATH=/usr/bin/google-chrome pnpm --filter @kizuna/web e2e` (omit the variable where `playwright install chromium` works). `e2e/global-setup.ts` starts Testcontainers Postgres, migrates, loads the small release in `e2e/fixture/release.json` (rewrite it with `e2e/fixture/build.mjs`), starts the API on 3101 (dev mailer, `GET /api/dev/mailbox`) and `next dev` on 3100. CI runs it on every pull request (job `e2e`); a failed test leaves a screenshot in `test-results/`. The API sends five sign-in links per address in ten minutes, and the tests use four (`auth.spec.ts`, one shared, one for each phone): a new test gets its learner from `newLearner`, which shares one. Projects: `desktop`, `android` (Chromium) and `iphone` (WebKit; CI only if it is not installed), e.g. `e2e --project android`. Steps of a session are in `e2e/session-steps.ts`. `next dev` must not run already in this folder. Build the server first: `pnpm exec turbo run build --filter=@kizuna/server`.

## Deploy (W06-7, staging on Vercel)
- `vercel.json`: project Root Directory `apps/web`, install and build run from the repo root (turbo builds the workspace packages it needs first), output `.next`. Set the project's Node.js version to 22.x in Vercel settings (`vercel.json` cannot; the root `engines` says `>=22`).
- `git.deploymentEnabled: false`: Vercel's Git integration does not deploy. `.github/workflows/deploy-staging.yml` (by hand only until W15) runs `vercel pull`, `vercel build --prod` and `vercel deploy --prebuilt --prod` after the API deploy job succeeds (Q1 b), then the smoke suite.
- `API_ORIGIN` (the Fly app origin, e.g. `https://<app>.fly.dev`) is read by `next.config.ts` at build time and baked into the `/api/*` rewrite. In CI it is the GitHub environment variable `STAGING_API_ORIGIN`; changing it needs a redeploy.
- The release CDN base (`cdn.<domain>` or an `r2.dev` URL, Q2) is configuration, never hardcoded: the API's `CONTENT_BASE_URL` (W10-4). The bucket must allow the web origin (CORS).
