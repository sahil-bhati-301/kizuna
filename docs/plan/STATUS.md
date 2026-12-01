# STATUS

Phase 0 · Week W03 (Pipeline III and release 0.1) · planned and approved · Updated: session 25 (/wp W03-7)
Light: 🟢 green at session 25 start (week 25% vs line 30% on day 2, 5h 9%); end figures pending. Run /budget with /usage figures at the start and end of every session.

## Next step
- W03-7 PR #35 open: owner review and merge; answer Q2–Q4 in docs/plan/wp/W03-7.md.
- W03-4 PR #34: merged.
- Next: W03 retro (/retro W03) once PR #35 is merged; all 7 W03 WPs are then done.
- W03 plan: 7 WPs, 5.5 M-eq (limit 7.2), ≈17.5%. The §7 W03-5 is split into W03-5 (build, DB load, determinism) and W03-7 (publish).
- W03 Tier A WPs (W03-1, W03-4): one per session, each in its own 5h window.
- Owner: confirm W02-3 D7 (ち/つ → じ/ず is rendaku); triage content/review/queue.yaml (O-7, 4,552 items); re-verify source licences (O-6) before the release.
- Owner: send /usage figures at the end of every session (none for W02-4, W02-5, W02-6).

## Active WPs
- W03-7 publish: done, PR #35 open. 0.1.0 publish: 15,350 files, 0 kanji without a stroke SVG. Publish writes the fingerprint (equal file: no-op; different: refused). Owner OPEN-Qs Q2–Q4.

## Merged in W03
- W03-4 validation and diff (PR #34) · W03-5 release build (PR #33) · W03-3 overrides (PR #27) · W03-2 feature tags (PR #28) · W03-6 keyword drafting (PR #29) · W03-1 relations v1 (PR #30) · keyword packets 002–018 (PRs #31, #32)

## Merged in W02 (all 6 WPs)
- W02-2 JMdict common subset → word (PR #19): 30,188 words
- W02-1 KanjiVG parser (PR #21): 6,728 kanji, 6,766 components, 42,567 kanji_component rows
- W02-4 Tatoeba → sentence (PR #22): 145,873 sentences, 838,146 word links
- W02-5 cross-checks → review queue (PR #23): 4,552 items
- W02-3 alignment → word_kanji (PR #24): 51,598 rows; 580 irregular (172 version skew)
- W02-6 reading enrichment (PR #25): `usage_weight`, `is_core`, `is_primary_of_kind`; no full-file run yet

## Merged in W01 (all 7 WPs)
- W01-1 Pipeline app, sources lock, fetcher (PR #9) · W01-6 kernel domain/ (PR #10)
- W01-4 Normalisation library (PR #11) · W01-2 content schema and types (PR #12)
- W01-3 KANJIDIC2 parser and Jōyō import (PR #13) · W01-5 KRADFILE parser (PR #14)
- W01-7 CI hygiene: Node 24 actions, .nvmrc (PR #15)

## Owner tasks
- O-3, O-4, O-5: done.
- O-6: re-verify licences at source (KANJIDIC2, KRADFILE, KanjiVG, JMdict, JmdictFurigana, Tatoeba, Unihan). Open; before the W03 release.
- O-7: triage the review queue. Open.
- Hosts: Tatoeba and Unicode allowed. GitHub release files stay refused in cloud sessions: owner uploads (JmdictFurigana) or we bundle from a pinned commit (KanjiVG).

## Blockers
- (none)

## OPEN-Q
- W03-7 Q2: the pinned Tatoeba files carry no author names, so chunks carry the sentence link only. Adding authors needs the `sentences_detailed` source.
- W03-7 Q3: should the dataset LICENSE embed the full CC BY-SA legal code, or only notices and URLs (current)?
- W03-7 Q4: should per-kanji failures block publish by default? Currently only dangling references block; per-kanji failures block only with `--strict`.

## Last decisions
- W03-7 (session 25): Q1 a chunks with hashed names; orphan rows go to `shared` under `unowned`; words and sentences are sorted before chunking; the dataset excludes `kizuna*` sources and original tables; `manifest.json` does not list itself or `release.json.gz`; the `compareKeys` property flake (signed zero) is fixed.
- W03-4 (session 24): rule counts live in the fingerprint; with an empty baseline only dangling references fail CI (Q5); `--strict` skips curriculum words (Q6); dropped rows are listed, never failing (Q7); the core-primary-reading rule needs a passing curriculum word (Q8); the fingerprint uses 64-bit sha256 prefixes (Q9); atomic kanji (no KanjiVG sub-elements) pass decomposition, but all-dropped ones fail (Q10, Q11); any removed core reading is core-lost (Q12).
- W03-5 (session 23): one current `content_release`; migration 0004 allows only the `is_current` true→false flip, plus a one-current index; reload of the same semver with equal content is a no-op, with different content is refused; 691 `kanji_component` rows without parents are dropped and counted; radicals come from the Unicode Kangxi block; KRADFILE is not a release table.
- W03-1 (session 22): componentless kanji count as one component, themselves (Q5); curated `visual_similar` weight 1.0 (Q6); curated pairs outside the teach set are skipped and counted (Q7); top-k caps are mutual, and the summary reports isolated kanji per kind (Q8); 静 is in the 青 series.
- W03-6 (session 21): authoring code in `apps/pipeline/src/authoring/`; `W_COPIED_MEANING` flag added; `authoring:sheet` writes one 120-row batch per run; packet component keywords come from the draft file, so later packets gain them only when regenerated after drafting.
- W03-2 (session 20): `position:` emits `none` and skips `unknown`; only core on/kun readings are tagged; `okurigana:yes` if any word_kanji row has okurigana; `field:`, `visual_cluster:`, `jlpt:` go to backlog.
- W03-3 Q2 (session 19): strict stale. A `remove` of a missing row and an `add` onto a different existing row fail the build. Idempotence = determinism on the same upstream.
- Keywords (after W03 approval): no Anthropic API key (O-8 dropped). Keywords are drafted in Claude Code sessions, one `/draft-keywords` session per 120-kanji packet, using plan budget instead of the Batch API (deviation from development-plan §2.5). W03-6 builds the tooling and drafts packet 001.
- W03 plan approved: all 12 OPEN-Q recommendations taken (keyword placeholders from KANJIDIC2 pass in 0.1; CI blocks on dangling references and rule regressions; one release in the DB; per-kanji chunks).
- W02 retro: calibration ≈3% per M-eq over three measured WPs (range 3–4); pooled with W01 ≈2.4; capacity ≈20 M-eq (15–25). Schedule kept; plan W03 at 8 M-eq. Weekly allowance reset on 30 Nov.
- W02-6: counted rows name a reading and are not irregular or jukujikun (ateji counts); per position; denominator includes non-Jōyō readings; nanori never primary; missing-core report covers on and kun.
- W02-3: okurigana matches on the conjugation stem (D2); JMdict version of JmdictFurigana is unknown (D6); rendaku only after a preceding element. D7 awaits confirmation.
- W02-5: Unihan.zip pinned whole; stroke items keyed by kanji; decisions record their evidence and are re-listed when it changes.
- W02-4: `(#entSeq)` index items link JMdict directly; lowest linked English meaning ID wins; Tatoeba .bz2 files committed whole.
- W02-1: `ord` is the pre-order index per kanji; KanjiVG bundle = 6,984 base files at commit 9d7220df, in a `bundled:` lock section.
- W02-2: headword skips search-only and irregular (iK, io, sK) forms; stagk/stagr not parsed (backlog).
- Sources are committed under content/sources/; a file over 50 MB gets a filtered subset with the upstream checksum pinned.
- W01-3: reading IDs keep okurigana and affix markers. W01-5: plain 月 stays 月; KRADFILE has no ⺼.
- Plan: docs/development-plan.md is the source for workflow; docs/architecture-design.md wins design conflicts.
- Cloud sessions cannot push wp/ branches: each WP works on its session branch.
- Local DB: `pnpm db:up`, `pnpm db:migrate`, `pnpm db:down`. In a cloud session, start Docker with `dockerd &` before the harness test.

## Flaky tests
- None
