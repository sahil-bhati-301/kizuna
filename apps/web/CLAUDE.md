# web: rules for Claude

Next.js App Router client for Kizuna (arch §7.1). May import only contracts, drills/grading, content types and `@kizuna/ui` (dependency-cruiser `web-allow-list`).

## Layout (`src/`)
- `app/(marketing|auth|app)/`: routes. `(app)/layout.tsx` wraps `AuthGuard` and `AppFrame`; pages use `useSearchParams` only under `Suspense`.
- `features/auth` (sign-in form, guard, sign-out), `features/onboarding`, `features/home`, `features/frame`, `features/release`.
- `shared/api`: contracts client (`ApiProvider`, `useMe`, `useUpdateSettings`) and `auth.ts` (Better Auth calls under `/api/auth`, not in the route table). `shared/nav/next-path.ts`: `safeNext`, `signInUrl`, `browserTimezone`.
- Onboarding done = `settings.ui.onboarded === true` (W06-6 Q2 stopgap until an `onboarded_at` column exists).

## How to test
- `pnpm verify:affected` (Vitest component tests with a stubbed `ApiProvider`; see `src/test-utils.tsx`).
- E2E (Docker needed): `E2E_CHROME_PATH=/usr/bin/google-chrome pnpm --filter @kizuna/web e2e` (omit the variable where `playwright install chromium` works). `e2e/global-setup.ts` starts Testcontainers Postgres, migrates, builds the server, starts the API on 3101 (dev mailer, `GET /api/dev/mailbox`) and `next dev` on 3100. Build the server first: `pnpm exec turbo run build --filter=@kizuna/server`.
