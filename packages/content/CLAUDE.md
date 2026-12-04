# content: rules for Claude

Read-only linguistic knowledge: Drizzle schema `content` and row types (arch §3.1, §7.5). Depends on nothing but drizzle-orm. Also holds the in-memory release index and its query API (W05-5).

## Public API (`src/index.ts` only)
- Tables (`kanji`, `radical`, `component`, `kanjiComponent`, `reading`, `word`, `wordKanji`, `sentence`, `relation`, `featureTag`, `itemKeyword`, `mnemonic`, `contentRelease`, `idRedirect`), row types (`Kanji`, `NewKanji`, ...), `buildReadingId`, `parseReadingId`.

## Rules
- Every table carries `source`, `source_version`, `license` (spread `provenance`).
- No foreign keys to other schemas. Our own keywords live in `item_keyword`, mnemonics in `mnemonic`; never mix them into dictionary-derived tables.
- `content_release` is immutable: DB triggers reject UPDATE, DELETE and TRUNCATE (migration `0002_content_release_immutable.sql`). Keep it when regenerating.
- Migrations are written to `packages/persistence/drizzle/` by the root `drizzle.config.ts`; hand-written ones use `drizzle-kit generate --custom`.
- `src/domain/` is pure. The integration test is `packages/persistence/test/content-schema.test.ts` (it uses the Docker harness).

## Release index (W05-5)
- `loadReleaseIndex(pool)` (`infra/load.ts`, takes any `{ connect() }` pool) reads the current `content_release` row and every table except `sentence` and `mnemonic` (Q1 a) in one read-only transaction; no current release throws `NoCurrentReleaseError`. Loaded once per process, no hot-swap (Q2 a): a release switch is a restart.
- `buildReleaseIndex(meta, rows)` (`runtime/build.ts`, pure) builds the index; rows and group arrays are frozen (rows one level deep), and the maps are read-only by type only (a `Map` cannot be frozen). Rows drop provenance columns. Queries in `runtime/queries.ts` (`kanjiById`, `readingsOfKanji`, `wordsOfKanji`, `wordsOfReading`, `relationsOf`, `featureTagsOf`, `keywordOf`, `resolveId`, ...) are O(1) map reads and never throw. A kanji ID is its literal; word IDs in relations, tags and keywords are `ent_seq` as text. Undirected relations are listed from both ends.
- The Testcontainers round trip lives in `apps/pipeline/src/release/index-roundtrip.test.ts` (pipeline already depends on content; the reverse would be a cycle).
