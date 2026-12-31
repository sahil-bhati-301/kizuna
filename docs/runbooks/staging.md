# Staging runbook (W06-7)

Deferred to W15 (owner, 2026-12-30). Until then, test on your own computer: docs/runbooks/local.md.

Owner steps, in order. `<domain>` is the domain from O-13.

1. **Vercel project.** It must be a staging-only project (the workflow deploys with `--prod`; never link the production project). Create a project for this repo, set Root Directory to `apps/web` and Node.js version to 22.x. Add the domain `staging.<domain>` to it. Run `vercel link` in the repo root and read `orgId` and `projectId` from `.vercel/project.json`.
2. **DNS.** Point `staging.<domain>` at Vercel (CNAME as Vercel instructs).
3. **R2.** Create a bucket (for example `kizuna-releases`). Either add the custom domain `cdn.<domain>` to it (domain on Cloudflare DNS, preferred) or enable the public `r2.dev` URL (staging only). In its CORS settings allow `GET` from `https://staging.<domain>`, or browsers refuse the kanji files. Create an API token with object read and write for that bucket.
4. **GitHub.** Secrets: `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` (plus the five from W06-4). `staging` environment variables: `STAGING_API_ORIGIN` (the Fly app origin), `STAGING_URL` (`https://staging.<domain>`).
5. **Fly secrets** (apps/server/CLAUDE.md): `WEB_ORIGINS=https://staging.<domain>`, `AUTH_BASE_URL=https://staging.<domain>/api/auth`, `TRUST_PROXY=true`, `CONTENT_BASE_URL=https://cdn.<domain>` (or the `r2.dev` URL; without it the browser gets no kanji details).
6. **Google.** In the OAuth client add the redirect URI `https://staging.<domain>/api/auth/callback/google`.
7. **Upload the release.** After `release:build` and `release:publish`:
   `S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com S3_BUCKET=<bucket> S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… pnpm --filter @kizuna/pipeline release:upload`
   The browser's index (`web-index.json`) and the manifest are uploaded last, so a failed upload leaves no new manifest; rerun to resume (files already there are skipped). Check: `curl -I https://cdn.<domain>/releases/0.1.1/manifest.json` shows `cache-control: public, max-age=60`; a chunk shows `immutable`.
8. **Deploy and smoke test.** Until step 10, start the deploy by hand: GitHub, Actions, Deploy staging, Run workflow, on `main`. The smoke test runs after each deploy. By hand: `SMOKE_BASE_URL=https://staging.<domain> pnpm smoke:staging`. It refuses any host that is not localhost or does not start with `staging.`.
9. **Owner check (AC5).** Sign in by email link and by Google on the staging URL, finish onboarding, see Home; record it in the W15 staging PR.
10. **Switch automatic deploys back on (Claude).** Restore the `workflow_run` trigger, the `if` on `deploy` and the `head_sha` checkouts in `.github/workflows/deploy-staging.yml` from git history.
