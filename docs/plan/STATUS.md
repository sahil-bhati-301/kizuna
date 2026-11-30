# STATUS

Phase 0 · Week W02 (Pipeline II: components, words, alignment) · planned and approved · Updated: session 18 (/wp W02-6)
Light: 🟢 green at session 18 start (week 8%, 5h 24%). Run /budget with /usage figures at the start and end of every session.

## Next step
- W02-6 PR #25 open: owner review and merge. Then the W02 retro.
- W02-3 D7 (ち/つ → じ/ず is rendaku) still awaits owner confirmation (PR #24 merged).
- O-7: triage content/review/queue.yaml into content/review/decisions.yaml.
- W01 retro done: measured ≈2% per M-eq, capacity ≈30 M-eq (coarse). Schedule kept; W02 is planned at 8 M-eq (§2.7), the surplus is reserve.
- Need from the owner: /usage figures at the end of session 16 (W02-5), session 15 (W02-4), session 14 (W02-1) and session 11.

## Active WPs
- W02-6 reading enrichment: done, PR #25 open. No full-file run yet (W03 wiring).

## Merged in W02
- W02-3 alignment → word_kanji (PR #24): 51,598 rows; 580 irregular (172 version skew).
- W02-5 cross-checks → review queue (PR #23): 4,552 items (2496 + 1827 decomposition, 4 no-data, 225 strokes). Unihan pinned.
- W02-4 Tatoeba → sentence (PR #22): 145,873 sentences kept
- W02-1 KanjiVG parser (PR #21)
- W02-2 JMdict common subset → word (PR #19)

## Merged in W01 (all 7 WPs)
- W01-1 Pipeline app, sources lock, fetcher (PR #9) · W01-6 kernel domain/ (PR #10)
- W01-4 Normalisation library (PR #11) · W01-2 content schema and types (PR #12)
- W01-3 KANJIDIC2 parser and Jōyō import (PR #13) · W01-5 KRADFILE parser (PR #14)
- W01-7 CI hygiene: Node 24 actions, .nvmrc (PR #15)

## Owner tasks
- O-3, O-4, O-5: done.
- O-6 (W01): re-verify the KANJIDIC2 and KRADFILE licences at source. Open; needed before the W03 release.
- W02 hosts: allowed by the owner in session 12. Tatoeba and Unicode download; GitHub release files (KanjiVG, JmdictFurigana) are still refused by the session's git proxy (W02 Q-G).
- O-7 (W02 day 5): triage the first review queue.
- W02 Q-G: done (session 12). The owner uploaded content/sources/JmdictFurigana.txt (12.2 MB, uncompressed, UTF-8 with BOM, 237,062 lines, all `text|reading|furigana`). Release dated 2026-11-25. KanjiVG is bundled by W02-1 from a pinned commit.

## Blockers
- (none)

## OPEN-Q
- (none open; W02 Q-G answered in session 12)

## Last decisions
- W02-6 (session 18): Q1 a and Q2 a. Counted rows name a reading and are not irregular or jukujikun (ateji counts); per position; the denominator includes non-Jōyō readings; nanori never primary; the missing-core report covers on and kun.
- W02-3 (session 17): owner revised D2 (okurigana matches on the conjugation stem) and D6 (JMdict version of JmdictFurigana recorded as unknown). D7 (ち/つ → じ/ず is rendaku) awaits confirmation. Rendaku only after a preceding element. JmdictFurigana sits in a new `uploaded:` lock section.
- W02-5 (session 16): Unihan.zip pinned whole and read in Node; stroke items keyed by kanji, decisions record their evidence and are re-listed when it changes; a Unihan multi-value entry matches if any value equals KANJIDIC2.
- W02-4 (session 15): `(#entSeq)` index items link JMdict directly; when there are several English meaning IDs, the lowest linked ID wins; ambiguous items stay in the `quality` denominator (backlog item on particles); Tatoeba .bz2 files are committed whole.
- W02-1 (Q4–Q7, session 14): `ord` is the pre-order index per kanji (PK unique, tree rebuilds from depth + ord); only kvg:radical general/tradit count as semantic; a merged split element takes part 1's place; code-point-less components get glyph 〓; `middle` → `unknown`. KanjiVG bundle = the 6,984 base files at commit 9d7220df, in a `bundled:` lock section.
- W02-2: headword skips search-only and irregular (iK, io, sK) kanji forms; 37 all-irregular entries take a reading as headword; senses without pos inherit the previous one; glosses without xml:lang are eng; stagk/stagr not parsed yet (backlog, for W02-3).
- W02 plan (session 12): all recommendations taken. Sources: commit compressed files under content/sources/; a file over 50 MB gets a filtered subset with the upstream checksum pinned. JMdict: all-language JMdict.gz, entries with any priority tag. W02-5 is M (adds Unihan); W02-6 added.
- W01 retro: calibration factor 0.24 (≈2.0% per M-eq against the planned 7.5%). Keep the schedule; do not pull work forward in the first month.
- W01-7: actions on checkout@v7, setup-node@v7, cache@v6, pnpm/action-setup@v6. Node comes from `.nvmrc` (22); `engines.node` stays `>=22`.
- W01-5: plain 月 stays 月 (radical null); KRADFILE has no ⺼, so W02 must not assume ⺼ from it. Provenance comes from the caller (W03-5).
- W01-3: reading IDs keep okurigana and affix markers (`食:kun:た.べる`, `生:kun:なま-`). Jōyō matching tries the exact form, then the bare kana; ambiguous fallbacks flag nothing and are reported. The Jōyō TSV comes from the official 2010 PDF.
- W01-2: content migrations live in packages/persistence/drizzle/; keywords are a separate `item_keyword` table (owner may revert to a column).
- W01-4: 月 as 肉 is keyed ⺼; ヴ/ヵ/ヶ convert by offset; a trailing `-` marks a prefix.
- Sources are committed under content/sources/; the Jōyō table is a checked-in TSV.
- Plan: docs/development-plan.md is the source for workflow; docs/architecture-design.md wins design conflicts.
- Cloud sessions cannot push wp/ branches: each WP works on its session branch.
- Local DB: `pnpm db:up`, `pnpm db:migrate`, `pnpm db:down`. In a cloud session, start Docker with `dockerd &` before the harness test.

## Flaky tests
- None
