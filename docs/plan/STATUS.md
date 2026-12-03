# STATUS

Phase 0 · Week W04 (Scheduler core and simulation · Gate 0) · planned and approved · Updated: W04 planning
Light: 🟢 green at W03 end (weekly 26% on day 2 of the window, line 80%). Run /budget with /usage figures at the start and end of every session.

## Next step
- All W04 WPs done; ADR-0002 accepted (O-11). Gate 0 (docs/plan/weeks/GATE-0.md): O-10 done by agent at the owner's request (95 ok, 5 flagged to backlog); main CI fixed (hotfix PR #44, merged). All criteria pass; owner decides go.
- No facet set or new limit passes the workload gate (W04-4: 30 runs, 0.0% pass everywhere). ADR-0002 proposes the launch set at 5 new a day as least bad; the CI gate stays report-only until the W09 planner caps or defers reviews.
- Gate 0 needs all 2,136 Jōyō kanji to pass validation (W04-5 closes the 54 core-reading failures) and O-10 (100-kanji spot check).

## Active WPs
- W04-4: done, PR #43 open (branch claude/adoring-goldberg-afyllr). `pnpm sim:facets`, report docs/plan/reports/W04-facet-experiment.md, ADR-0002 proposed. Lightest run p50 17.66 / p90 32.97 min. Full verify green, 879 tests.
- W04-3: done, PR #42 open (branch claude/beautiful-mccarthy-uv7ixj). Stub planner, day loop and workload gate in `packages/sim`; `pnpm sim:workload --report-only` in CI. Launch set FAILS (0/200 pass, p50 20.9 / p90 32.81 min): lapse ×0.3 with no floor traps items; median-based capacity runs ≈ 11.2 min. Full verify green, 875 tests.
- W04-2: done, PR #41 open (branch claude/peaceful-gates-3368sf). `packages/sim` synthetic learner: exponential ground truth with spacing effect, typed/MC answers, latency, adherence, population; dev and CI only. Full verify green, 798 tests.
- W04-1: done, PR #40 open (branch claude/awesome-fermat-i9oh3a). `packages/memory` domain: grades, Learning flow, ts-fsrs 5.4.2 per facet family, stages. Full verify green, 722 tests.
- W04-5: merged (PR #38). `release:build --strict` exits 0; 0.1.1 fingerprint committed.
- W04-6: done, PR #39 open (branch claude/funny-darwin-z2t26u). `content/sim/curriculum-0.1.1.json.gz` committed (2,136 kanji, 5,895 words, 175 KB).

## Merged in W03 (all 7 WPs)
- W03-3 overrides (PR #27) · W03-2 feature tags (PR #28) · W03-6 keyword drafting (PR #29) · W03-1 relations v1 (PR #30) · keyword packets 002–018 (PRs #31, #32) · W03-5 release build (PR #33) · W03-4 validation and diff (PR #34) · W03-7 publish (PR #35)
- 0.1.0: 15,350 published files, 0 kanji without a stroke SVG, core-reading failures 54, curriculum-word failures 275 (report only), 691 `kanji_component` rows dropped (listed).
- Relations: `shares_component` 11,381 · `visual_similar` 6,575 · `phonetic_series` 754; 1,047 kanji have no phonetic series.

## Merged earlier
- W02 (6 WPs, PRs #19, #21–#25): JMdict subset, KanjiVG, Tatoeba, cross-checks, alignment, reading enrichment.
- W01 (7 WPs, PRs #9–#15): fetcher, kernel domain, normalisation, content schema, KANJIDIC2, KRADFILE, CI hygiene.

## Owner tasks
- O-6: re-verify licences at source (KANJIDIC2, KRADFILE, KanjiVG, JMdict, JmdictFurigana, Tatoeba, Unihan); open, needed before the dataset is used publicly.
- O-7: triage content/review/queue.yaml (4,552 items). W02-3 D7: confirm ち/つ → じ/ず is rendaku.
- O-9: review keyword drafts from content/authoring/keyword-review.csv (about 120 a week). O-10 and O-11 fall in W04 (O-11: accept or amend ADR-0002). O-10 sheet: content/review/spot-check-0.1.1.csv (seed 1).
- Send /usage figures at the end of every session; note when the weekly window resets.
- Hosts: Tatoeba and Unicode allowed. GitHub release files stay refused in cloud sessions (owner uploads, or bundle from a pinned commit).

## Blockers
- (none)

## OPEN-Q
- (none)

## Last decisions
- O-10 (owner, 2026-12-03): delegated the 100-kanji spot check to Claude; 95 ok, 5 flagged (backlog). Recorded as an agent check, not a hand check.
- O-11 (owner, 2026-12-02): ADR-0002 accepted. Launch set meaning, context, word_meaning; default new limit 5; flagged facets off. Gate 0 may pass with the workload gate failing, noted; rerun `pnpm sim:facets` when the W09 planner lands.
- Hotfix (2026-12-03): CI workload step uses `pnpm -s` so the pnpm banner no longer corrupts workload.json; main's `verify` was red since cde0b0d.
- W04-3 Q4–Q11 (owner): capacity = goal ÷ median latency weighted by the due mix; lessons spend budget (out of review time); catch-up grace = first 3 study days after a break ≥ 3 days; p50/p90 pooled over studied learner-days, nearest rank; at most one ground-truth lapse per trace per day; a word's first prompt per facet is a lesson; capacity keeps the median; CI gate report-only until the W04-4 ADR.
- W04-2 Q3–Q6 (owner): "I don't know" on typed answers only (MC always guesses); 85% is the overall study rate including 7-day breaks; difficulty shrinks stability, R = exp(−t / (s·e^(−d))); implementer's ground-truth defaults accepted as provisional, W04-4 sweeps them.
- W04-1 Q5–Q7 (owner): pin ts-fsrs 5.4.2 (FSRS-6; 6.x needs Node ≥ 24, repo is on 22); `enable_short_term=false`; lesson-day typed misses keep the next learning day, the 2-day step starts from the come-back day.
- W04-5 Q2 (owner): all 34 suggested core readings accepted, written as owner overrides (`content/overrides/gate0-q2.yaml`).
- W04-5 Q3 (owner): the 40-line summary limit covers the tag-count block only; the full summary (67 lines) stands.
- W03-7 Q2–Q4 (owner, after retro): Tatoeba chunks keep the sentence link only (authors before launch, backlog); LICENSE keeps notices and URLs, no full legal code; only dangling references block publish by default, `--strict` for Gate 0 and public releases.
- W03 retro: calibration 0.80 over seven WPs (≈2.5% per M-eq); pooled with W02 ≈2.7; capacity ≈22 M-eq. Schedule kept.
- W03-7: one chunk per kanji, words and sentences in chunks of 1,000 with hashed names; the dataset excludes `kizuna*` sources and original tables; publish writes the fingerprint (equal: no-op, different: refused).
- W03-4: only dangling references fail CI against an empty baseline; `--strict` is the Gate 0 target; any removed core reading is core-lost; fingerprint uses 64-bit sha256 prefixes.
- W03-5: one current `content_release`, migration 0004; reload of equal content is a no-op, different content is refused; radicals from the Unicode Kangxi block.
- Keywords: drafted in Claude Code sessions, one `/draft-keywords` session per 120-kanji packet; no API key. KANJIDIC2 placeholders pass in 0.1.
- Sources are committed under content/sources/; a file over 50 MB gets a filtered subset with the upstream checksum pinned.
- Plan: docs/development-plan.md is the source for workflow; docs/architecture-design.md wins design conflicts.
- Cloud sessions cannot push wp/ branches: each WP works on its session branch.
- Local DB: `pnpm db:up`, `pnpm db:migrate`, `pnpm db:down`. In a cloud session, start Docker with `dockerd &` before the harness test.

## Flaky tests
- None (the W03-4 `compareKeys` signed-zero flake was fixed in W03-7).
