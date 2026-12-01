# STATUS

Phase 0 · Week W04 (Scheduler core and simulation · Gate 0) · not planned · Updated: W03 retro
Light: 🟢 green at W03 end (weekly 26% on day 2 of the window, line 80%). Run /budget with /usage figures at the start and end of every session.

## Next step
- Owner: answer W03-7 Q2–Q4 (docs/plan/wp/W03-7.md).
- Then `/plan-week W04`. W04 is the Gate 0 week: W04-1 to W04-4 (FSRS adapter, sim, workload gate, facet report) and `/gate 0`.
- W03 measured ≈2.5% per M-eq (0.80 × estimate); capacity next week ≈22 M-eq (range 18–26). Plan at 8 M-eq or more; Tier A WPs still run 4–5% (one per session, own 5h window).
- Gate 0 needs all 2,136 Jōyō kanji to pass validation: 54 fail the core-reading rule today. Plan a named fix task (overrides or accepted exceptions) in W04; there is no WP slot for it.

## Active WPs
- (none). All 7 W03 WPs merged.

## Merged in W03 (all 7 WPs)
- W03-3 overrides (PR #27) · W03-2 feature tags (PR #28) · W03-6 keyword drafting (PR #29) · W03-1 relations v1 (PR #30) · keyword packets 002–018 (PRs #31, #32) · W03-5 release build (PR #33) · W03-4 validation and diff (PR #34) · W03-7 publish (PR #35)
- 0.1.0: 15,350 published files, 0 kanji without a stroke SVG, core-reading failures 54, curriculum-word failures 275 (report only), 691 `kanji_component` rows dropped (listed).
- Relations: `shares_component` 11,381 · `visual_similar` 6,575 · `phonetic_series` 754; 1,047 kanji have no phonetic series.

## Merged earlier
- W02 (6 WPs, PRs #19, #21–#25): JMdict subset, KanjiVG, Tatoeba, cross-checks, alignment, reading enrichment.
- W01 (7 WPs, PRs #9–#15): fetcher, kernel domain, normalisation, content schema, KANJIDIC2, KRADFILE, CI hygiene.

## Owner tasks
- Q2–Q4 on W03-7 (below). O-6: re-verify licences at source (KANJIDIC2, KRADFILE, KanjiVG, JMdict, JmdictFurigana, Tatoeba, Unihan); open, needed before the dataset is used publicly.
- O-7: triage content/review/queue.yaml (4,552 items). W02-3 D7: confirm ち/つ → じ/ず is rendaku.
- O-9: review keyword drafts from content/authoring/keyword-review.csv (about 120 a week). O-10 and O-11 fall in W04.
- Send /usage figures at the end of every session; note when the weekly window resets.
- Hosts: Tatoeba and Unicode allowed. GitHub release files stay refused in cloud sessions (owner uploads, or bundle from a pinned commit).

## Blockers
- (none)

## OPEN-Q
- W03-7 Q2: pinned Tatoeba files carry no author names; chunks carry the sentence link only. Authors need the `sentences_detailed` source.
- W03-7 Q3: should the dataset LICENSE embed the full CC BY-SA legal code, or only notices and URLs (current)?
- W03-7 Q4: should per-kanji failures block publish by default? Now only dangling references do; per-kanji failures block with `--strict`.

## Last decisions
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
