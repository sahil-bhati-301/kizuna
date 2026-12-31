# Backlog

Out-of-scope finds go here, not into code. One line each, with the WP that found it.

## Should-fix
- (W00-5 OQ-1, owner decision session 4) kernel: move pure code under packages/kernel/src/domain/ so the repo-wide domain lint and dependency-cruiser rules cover it; replace the source-scan stand-in. Done: W01-6.
- (W03-7 review) publish: `manifest.json` does not list itself or `release.json.gz`; list them or document why not.
- (W03-7 review) publish: per-kanji failures (the 54 core-reading ones) block a publish only with `--strict` (Q4); revisit once the owner answers Q4.
- (W03-7 review) CI: the publish-twice determinism step runs only on CI and has no local test.
- (W03-5 review) CI: the 3-minute build target is measured (full build 29 s, load 13 s) but not enforced.
- (W03-2) tags: a word with no `word_kanji` rows gets no tags, so `phenomenon:irregular` cannot appear for it. Revisit if such words reach the build.
- (W03-7 Q2) Tatoeba: chunks link the sentence only; pin `sentences_detailed` and add an author field before public launch.
- (W03 retro) tags: W03-2 AC4, per-family tag counts on the full build, moved to W03-5 and was not reported; add the counts to the release summary.
- (W05-5 review) content: index rows are frozen one level deep, so jsonb fields such as `senses` stay mutable; deep-freeze them if a consumer ever mutates content.
- (W05-5 review) server: a failed `loadReleaseIndex` exits 1 through `main().catch`, but `main.ts` has import side effects, so no test covers it; split the entrypoint from `main()` to make it testable.
- (W05-4) outbox: no cleanup of old published rows yet; add a scheduled delete before the table grows (W16 at the latest).
- (W05-4) migration 0006 still says the worker uses `kizuna_app`; the worker now uses `kizuna_worker` (0007). Merged migration left unedited; fix the comment in the next migration that touches roles.

- (W06 planning, Neon check) production database (W16): Neon's 2026 incidents hit mainly scale-to-zero compute, so run production on always-on compute, and use a paid plan with 14-day point-in-time recovery (arch §7.8); re-check Neon's status history before launch.

## Ideas
- (W01-4 review) markers: `parseReading` accepts inner or doubled hyphens as stem text (`--た`, `た--`, `た-べる`); decide whether they should be a typed error. Owner call before W01-3 relies on it.
- (W01-4 review) kana: half-width katakana (U+FF66–FF9F) and Small Kana Extension (U+1B130–1B16F) pass through unconverted and are not in KANA_EXCEPTIONS; list them or normalise half-width at the parser edge. Also not normalised: the Kangxi Radicals block (⽔ etc.).
- (W01-4) radicals: 月 as 肉→130 is keyed as ⺼ (U+2EBC) because plain 月 is radical 74. KRADFILE uses plain 月, so W01-3 and W01-5 must decide how to map it.
- (W00-4) spec cross-check: optional allowlist so intended duplicate numbers stop showing, then fail on new duplicates.
- (W01-7) CI: pnpm/action-setup@v6 self-installs pnpm v11, then switches to v10.28.0 from `packageManager` and warns about the PNPM_HOME layout. Harmless; it goes away when the repo moves to pnpm 11 (or pin the action's `version`).
- (W00-6) cloud environment: start dockerd in the environment setup script so the Testcontainers harness runs in cloud sessions without a manual step.
- (W05 retro) CI: two suites have timed out under load this week (sim workload properties, depcruise app-to-app); cap turbo test concurrency in CI if a third appears, rather than raising timeouts again.

## Deferred
- (W02 planning) KanjiVG stroke SVGs for the web (validation needs a stroke SVG per teachable kanji): W02-1 parses only the tree and stroke counts; W03-5 static chunks must export them.
- (W02 planning) review queue: add W02-3 irregular alignments as queue items once the queue format exists.
- (W00-1 review) dependency-cruiser: add an apps-to-apps boundary rule once apps/ exists. Planned: W01-1.
- (W00-1 review) dependency-cruiser: widen the domain-no-io banned module list (currently partial).
- (W00-2) CI: bump actions/checkout, setup-node, cache and pnpm/action-setup to Node 24 majors (v4 warns about Node 20 deprecation). Done: W01-7.
- (W00-2) CI: add .nvmrc or engines.node so local and CI Node versions come from one place. Done: W01-7.
- (W01-6 review) dependency-cruiser: add a repo-level fixture test that cruises a deliberate I/O import from a domain/ file, so the domain-no-io rule is proven end to end (purity.test.ts used to do this for kernel only). Done: W05-6.
- (W00-5) kernel: production ID generators need a crypto-seeded `Rng` wired at the composition root; `createSeededRng` is 32-bit and not secure. Done: W05-2 (`apps/server/src/ids.ts`).
- (W01-3) sources lock: nothing verifies the new `transcribed:` entries yet. Add a check that each checked-in file's sha256 matches its lock entry (CI or `sources:verify`).
- (W01-3 review) Nine Jōyō readings are absent from KANJIDIC2 and are only reported (塞, 羨, 曽 ゾ, 速, 中 ジュウ, 丼 どん, 務, 踊, 絡). Decide whether the pipeline adds them as Jōyō-sourced reading rows.
- (W01-3) The Jōyō 付表 (special word readings) is not imported. It is a candidate input for the words work (W02).
- (W02-2) The XML tokenizer is duplicated between domain/kanjidic, domain/jmdict and domain/kanjivg (W02-1) (candidate for a shared lib).
- (W02-1) radicals: 阝 (and KanjiVG's ⻖ U+2ED6, ⻏ U+2ECF) get radical null; map by position (left → 170 阜, right → 163 邑) in the W01-4 table or W03 overrides.
- (W02-1) KanjiVG positions ⿵/⿶ and `middle` map to `unknown` (21 rows); decide whether the schema vocabulary needs them.
- (W02-2) stagk and stagr are ignored by the W02-2 parser; W02-3 alignment should consider them.
- (W02-4 review) Tatoeba: 241,369 index items in kept sentences are ambiguous, mostly particles (は, を, の), which pulls `quality` down. Resolve them via the reading or `{form}` surface, or leave function words out of the denominator.
- (W02-3) Q5 tie-break between kun readings that share a stem and differ only in okurigana: 楽しみ links 楽 たの.しい (lowest ID), not たの.しむ. Rank by the longer okurigana prefix matched, or prefer the verb reading for nominalised forms; or fix through W03-3 overrides. Same family (W02-3 review): under D2 a one-kana okurigana (う.む, い.く) matches on an empty stem, so a verb reading can beat a reading without okurigana through the Jōyō, on/kun or lowest-ID steps alone.
- (W02-6) enrichment has no full-file run: `importAlignmentFiles` drops the words and readings, so the W03 wiring must pass them through to `importEnrichment`. W03-4 validation reads `is_core`.
- (W03 planning) feature tags `field:` (needs the semantic-field taxonomy), `visual_cluster:` (needs a clustering rule over W03-1 edges) and `jlpt:` (needs a licensed community list) are not in W03-2.
- (W03 planning) release reload: W03-5 replaces content rows; before learner data exists (W07), reloads must deprecate and redirect removed IDs through `id_redirect`.
- (W03-2) feature tag `field:` is not computed: it needs the semantic-field taxonomy (~60 fields).
- (W03-2) feature tag `visual_cluster:` is not computed: it needs W03-1 output and a clustering rule.
- (W03-2) feature tag `jlpt:` is not computed: it needs a licensed community list.
- (W03-4) 0.1.0 validation: 54 Jōyō kanji fail the core-reading rule, which blocks `release:build --strict` (Gate 0). Fix by overrides or owner review in W04.
- (W03-4) 275 curriculum words fail the curriculum-word rule (irregular alignment). Report-only until W10 defines the curriculum (Q2, Q6).
- (W04-5) Tags are computed before overrides, so `tags reading` and `reading_kind` ignore owner core choices; move overrides before tags if that matters.
- (W04-5) 宛先/宛名 align to the KANJIDIC2 suffix reading 宛:kun:-あて (not Jōyō), not to the Jōyō あ.てる (stem あて). Not an alignment bug: the stem form is not matched to the Jōyō okurigana reading. Decide whether Jōyō verb readings should also match their stem (あて = あ.てる minus る) in W02-3 alignment rules (Tier A).
- (W04-5) Release manifest `overrides` entries list id, file, author and table only; add `reason` so the manifest alone shows provenance.
- (W04-1 review) D₀ per facet family has no separate setting: it comes from FSRS weights w[4]/w[5], which also drive mean reversion. Before a hand-set D₀ ADR (Q2), add a `d0` field to the family params rather than editing w[4]/w[5].
- (W04-1) `Trace.cameBack` (marks the first come-back day, Q4a/Q7) has no column in `memory_trace` (§7.5). W07 persistence must store it or derive it.
- (W04-2 review) dependency-cruiser never resolves `@kizuna/*` package imports (package exports point to dist/, which the config excludes), so module-boundary rules only catch relative-path imports. Add a resolver alias to src (tsConfig paths or `enhancedResolveOptions`) and re-check every cross-module rule. Until then, `packages/sim/src/boundaries.test.ts` enforces "nothing imports sim". Done: W05-6.
- (W04-2 review) sim adherence: a short geometric break can start the day after a 7-day break, lengthening it slightly; `answer.dontKnowRate` is not range-checked to [0, 1].
- (W04-3) dependency-cruiser `domain-no-io` omits `node:zlib` (and possibly other builtins); in `packages/sim/src/domain/` only `boundaries.test.ts` catches it. Extend the list to all `node:` builtins. Done: W05-6.
- (W04-3 review) Stub planner caps due items by count only; also cap by time spent so a day of slow items cannot overrun the budget.
- W04-4: desired retention 0.85 vs 0.90 (arch §14 item 4) not swept; the facet matrix fails everywhere, so it is not borderline. Rerun after the W09 planner.
- Gate 0 spot check (O-10, 2026-12-03): place-name words missing (栃木, 茨城); 頰 has no words (JMdict 頬 spelling vs Jōyō 頰); 潰 core readings miss かい; 餌 stroke count (15 with 飠 vs 14) and missing じ. Minor glosses: 周辺, 惜しむ. Optional core kun: 敵 かたき, 善 よ.い.
- (W05-6) `apps/pipeline/src/domain/diff/` imports `node:crypto` (createHash) in a `domain/` file; `domain-no-io` now bans every builtin, so the rule has a path-scoped exception in `.dependency-cruiser.cjs`. Fix: inject the hasher, or move the hashing to `infra/`, then drop the exception.
- (W05-1 review) `@kizuna/contracts` barrel exports `buildOpenApiDocument`, so `zod-openapi` reaches the browser bundle (browser-safe, only bloat). Move it to an `./openapi` subpath export before W06-3 uses the client.
- (W05-1 review) problem+json: `type` is a plain string (RFC 9457 says URI reference) and `instance` is required (RFC: optional). Revisit when W05-2 writes the error handler.
- (W05-4) Chain `pnpm db:migrate` with the pg-boss install (`pnpm --filter @kizuna/server migrate:jobs`) so local and deploy migrate in one step (root package.json, outside W05-4's packages).
- (W06-2 review) Domain purity rules (`domain-no-io`, `sub-module-domain-kernel-only`, the ESLint domain rule) do not catch `fetch` or `process` used as globals. Add a `no-restricted-globals` rule for `domain/` folders.
- (W06-2) `domain-no-io` in `.dependency-cruiser.cjs` matches `/src/domain/` only (a kernel test pins the path); sub-module domains rely on `sub-module-domain-kernel-only`. Generalise to `/src/(*/)?domain/` and update the kernel test.
- (W06-1) Magic-link rate limits (5 per IP, 3 per email, 10 min) live in process memory: per API instance and reset on restart. Move them to Postgres or Redis before the API runs more than one instance. Better Auth's own limiter is off; other /auth routes have no per-IP limit yet (account §7.8).
- (W06-1) `identity.user.deleted_at` is not checked at sign-in or session lookup; W16 deletion must revoke sessions or the lookup must refuse deleted users.
- (W06-1) Passkey table (account §7.5) not created: passkeys are out of scope until the passkey WP.
- W06-5: bound the size and number of keys of the `reminders` and `ui` objects in `PATCH /v1/me/settings`.
- W06-5: lock the settings row (or re-read it) in `update-settings.ts` so the `changed` list is exact under concurrent PATCHes.
- (W08-2 PR review) drills: `scripts/build-fixture.mjs` drops the `word_kanji` rows of kanji that are not school kanji, so such words get grade 0 in tests instead of 9. Keep the rows and rebuild the fixture and goldens.
- (W06-6) Settings: the sign-in `/dev/mailbox` route and the Playwright stack are not run in CI yet; add an e2e job (needs Docker and Playwright browsers). Done: W08-5.
- (W06-8) `PATCH /v1/me/settings` still accepts a `ui.onboarded` key (now unused); reject or strip that reserved key so stale data does not build up again.
- (W06-3) web: the app frame renders two `<nav aria-label="Main">` (one hidden per width). axe passes; use one nav when the frame gets real content.
- (W06-4) Not verified without vendor accounts: `BYPASSRLS` for `kizuna_maint` on Neon, the Fly build context with `--config`, the image size on the GitHub runner. Check them in W15-5.
- (W07 planning) memory: no job yet creates future `review_event` partitions, prunes `review_idempotency` after 35 days or writes trace checkpoints; needed in W16 at the latest (`db.maintenance`), together with the outbox cleanup.
- (W07-1) memory: `ensure_review_event_partitions` is owner-only, so the W16 job needs an owner connection or a migration that lets it run; a month whose rows already sit in the default partition must have them moved first. `exposure_event` has no `user_id` index, so account deletion scans it.
- (W07-2 review) memory: an answer, or a duplicate, on a `new` or `suspended` trace throws and fails its whole batch. Unreachable today; decide the outcome before any command can suspend a trace.
- (W07-2 review) memory: event payloads take `userId` from the `learner` argument while rows take it from `app.user_id`. Check that they match, or read both from one place.
- (W07 planning) memory: the 28-day acceptance window and 7-day session expiry belong to `drills` (W08-3); `recordReviews` trusts its caller for them.
- (W07-3) memory: a self-report, placement or import trace starts with a `lastReviewAt`; an answer clamped to before it would make ts-fsrs throw on negative days. Decide (leave out or clamp) in the first WP that creates such a trace (W10).
- (W07-4 review) content: `@kizuna/memory` now loads `drizzle-orm/pg-core` at run time through the index of `@kizuna/content` (about 0.25 s at import, also in `sim`). Give `content` a light entry point for the release index and its queries.
- (W07-4 review) memory: one `new` or `suspended` trace makes `getSnapshot` throw for that user. Unreachable today; decide with the W07-2 line on suspended traces.
- (W07-4 review) memory: `kanjiMastery` scans all of the learner's traces on every call. Index them once for group mastery (W13).
- (W07-5 review) scripts: the 60-line cap in `verify-summary.mjs` can cut the repeat command of a second failing property. Print the first line of every failure before the details.
- (W08 planning) memory: a card missed and then typed right on the same day gets a stored `due_at` 3 days out while its S is about 0.2 days (recall then about 66%), because ts-fsrs keeps Good at least one day above Hard and Hard above Again. The planner follows recall (W08-3 Q1 a); decide in W09-1 whether `due_at` should hold that date too.
- (W08 planning) drills: decide in W09-2 whether a repeated typed answer in one session (relearn) counts for scheduling. The simulation leaves relearn steps out of FSRS; `recordReviews` counts every typed answer, and each extra miss shrinks S sharply (13.8 → 1.7 → 0.4 → 0.1 days).
- (W08-1 review) boundaries: the global `exclude` of `dist/` hides npm packages whose entry is under `dist/` from every npm-based rule. Limit the exclude to workspace `dist/` folders.
- (W08-1) drills: decide in W11-2 whether romaji `honn` and `matcha` are converted as a Japanese keyboard would.
- (W08-2) drills: `rejects` also holds spelling variants and plurals from other items, so for 中 (center) a typed "centre" is wrong, and for 原 (plain) "plains". Decide in W11-1 whether British and American spellings and plurals of an accepted meaning count as right.
- (W08-2) drills: every kana form of an entry is accepted (AC 3), also the forms JMdict marks as irregular (`ik`) or search-only (`sk`), such as おみあげ for お土産. Decide before words appear (W10-2) whether those stay out.
- (W08-2) drills: E5 shows only the written form, so for 生物 (せいぶつ) the meaning of its other entry, "raw food", is wrong. Decide before words appear (W10-2) whether the prompt adds the reading.
