# pipeline: rules for Claude

Content pipeline CLI (pipeline.md §8.2): import → normalise → enrich → validate → publish. Only the sources stage exists so far (W01-1).

## Sources (`src/sources/`, public API `index.ts`)
- `content/sources.lock.yaml` pins each source: `id, url, version, fetched, file, sha256, license` (all required; `validateLock`/`parseLock` reject gaps). The sha256 is of the compressed file.
- Compressed files are committed under `content/sources/` (owner decision), with `README.md` attribution (CC BY-SA 4.0, EDRDG). Never gitignore them.
- `fetchSource`: a stored file matching the pin is a cache hit with no network. Otherwise download, verify, store; a mismatch throws `ChecksumMismatchError` naming the source and the re-pin command, and the CLI exits 1.
- `pinSource`: unconditional download that returns the new sha256; the CLI `pin` writes it and the date into the lock.
- Commands: `pnpm --filter @kizuna/pipeline sources:fetch [id]`, `sources:pin [id]`. Behind the agent proxy set `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt`.
- `bundled:` entries (KanjiVG) are built from a pinned upstream commit, validated by `parseBundled` (adds `commit`) and never fetched: `pnpm --filter @kizuna/pipeline kanjivg:bundle <clone>` rebuilds `kanjivg.xml.gz` byte for byte. `transcribed:` (Jōyō) is not parsed by code.
- `uploaded:` entries (JmdictFurigana) are owner uploads from release pages the session cannot reach, validated by `parseUploaded` (adds `upstream_sha256`, the sha256 of the file as downloaded, and `jmdict_version`) and never fetched.
- Full-file smoke runs: `jmdict:run`, `kanjivg:run`, `alignment:run` (JMdict + KANJIDIC2 + JmdictFurigana, about 8 s), `tatoeba:run` (needs `bzip2` and `tar` on the PATH: Node has no bzip2; 14 s, about 1 GB).
- Tatoeba (W02-4): four `.bz2` files pinned in `sources:`. Index items are `headword(reading)[sense]{form}~`; `(#id)` names the JMdict entry directly. Ambiguous or unknown words are reported, never guessed. Q1 a and Q2 a (quality = mapped / all index items) are in `domain/tatoeba/build.ts`.
- Review queue (W02-5): `pnpm --filter @kizuna/pipeline review:build` runs the KRADFILE/KanjiVG and stroke cross-checks (`domain/crosscheck`, I/O in `review/`), writes generated `content/review/queue.yaml` + `summary.txt`, and skips items listed in hand-edited `content/review/decisions.yaml` (keyed by item ID; an optional `evidence` copied from the queue item makes the item re-appear, marked `changedSinceDecision`, if the sources later change). Stroke IDs are `strokes:U+XXXX`. Unihan is pinned whole as `Unihan.zip`; the CLI reads `Unihan_IRGSources.txt` from it. Needs `pnpm --filter @kizuna/content build` first.
- Alignment (W02-3): `domain/furigana` parses JmdictFurigana (`parseJmdictFurigana` strips the BOM; segment indices are code points) and `alignWords` gives one `word_kanji` row per Han character of each headword (I/O in `import/alignment.ts`). Rules, all in `domain/furigana/align.ts`:
  - Q1 a: h → p counts as `rendaku`, and voicing plus sokuon on one kanji is `rendaku` (北 ほく → ぽっ). Also counted as rendaku (owner to confirm): ち/つ → じ/ず, as modern spelling writes 世界中 せかいじゅう. Rendaku (all three kinds) applies only to a segment with a preceding element (segment start > 0); a word-initial segment that matches only through voicing is `irregular`, reason `no-matching-reading`. Sokuon: final つ/ち/く/き → っ, readings of two kana or more, at any position.
  - Exact matches beat sound-changed ones; then Q5 a: full okurigana match, Jōyō, on before kun, lowest ID (code point). A segment where Q5 chose is a `tieBreak`.
  - D2 (revised, session 17): a reading with okurigana matches if the headword text after the kanji starts with the okurigana minus its last kana (しむ → し), so 楽しみ, 生き物 and 食べ物 match and a one-kana okurigana always matches. A full okurigana match is Q5 step 1. Otherwise `irregular`, reason `okurigana-mismatch`.
  - Q2 a / D5 spans: every kanji `jukujikun` (`ateji` in an ateji form), reading null, the first row holds the span kana. Q3 a: in an ateji form, unmatched kanji are `ateji`. Q4 a: 々 takes the preceding kanji. D3: a word missing from JmdictFurigana is version skew, all rows `irregular` with null kana. D4: a kanji not in the `kanji` rows is `irregular`, reason `missing-kanji`.
  - Surface kana are hiragana. `WordRow.headwordInfo` carries the headword's ke_inf codes (D1).
- Enrichment (W02-6): `domain/enrich` (`enrichReadings`, pure) fills `usage_weight`, `is_core`, `is_primary_of_kind`; `import/enrich.ts` wires it (no CLI yet). Q1 a/Q2 a; counted rows = named reading and phenomenon not `irregular`/`jukujikun`; `is_core` = Jōyō + a counted row from an `is_common` word; nanori never primary; the report lists `missingCore` (on/kun only) and `tieBreaks`.
- Overrides (W03-3): `domain/overrides` validates `content/overrides/*.yaml` (tables `kanji`, `readings`, `kradfile`; ops set/add/remove; see that README) and `applyOverrides` runs last: a `set` or `remove` on a missing row is stale and throws (strict, Q2); `add` onto an existing row throws unless byte-identical (no-op); `overrideSummaryLines` lists applied overrides. Overridden rows keep upstream provenance (Q1 a); `assertProvenance` fails on any empty source/version/licence; `import/provenance.ts` builds it from a lock entry. `pnpm --filter @kizuna/pipeline review:apply` writes `content/overrides/review.yaml` from `accept` decisions. Not yet wired into the release build (W03-5).
- CLI files run under Node type stripping: no parameter properties, no enums, `.ts` import suffixes.

## Rules
- Tests use a local HTTP stub, never the real network.
- An app may not import another app (dependency-cruiser `no-app-to-app`).
- Other sources (KanjiVG, JMdict, ...) are W02.
