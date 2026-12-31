# drills: rules for Claude

Session planning, exercises and grading (arch §2.2, §6). Spec digest: docs/specs/drills.md; grading also docs/specs/memory.md §4.3. So far: grading (W08-1) and the exercises E1, E4 and E5 (W08-2).

## Public API
- `@kizuna/drills/grading` (`src/grading/index.ts`): the only entry `apps/web` may import. `@kizuna/drills` (`src/index.ts`) re-exports it.
- `grade(key, response)` returns `{ result, normalised, matched, typoTolerated }`. Pure, deterministic and total: any string gives a result, nothing throws. The browser uses it for instant feedback; the server's decision counts.
- Types `AnswerKey` (`meaning`, `reading`, `choice`), `AnswerResponse`, `GradeResult`, `GradedAnswer`. Key texts are raw; `matched` is the raw entry.
- `GRADER_VERSION`: change it with any change that can alter a result, WanaKana updates included (`wanakana` is pinned exactly).

- `generateExercise(ix, { type, input, itemId }, rng)` returns an `ExerciseSpec` (schema in `contracts`); `buildLessonCard(ix, kanji)` a `LessonCard`. Both pure. `ExerciseUnavailableError`: the release lacks the item, its meanings or enough wrong choices.
- `putSpecs(tx, specs)` stores specs once each and returns their hashes in the order given; `hashSpec(spec)` is SHA-256 over canonical JSON. Server only. Call `putSpecs` once per transaction (lock order).

## Layout
- `src/grading/`: `index.ts` (types, `grade`), `normalise.ts` (shared helpers), `meaning.ts`, `reading.ts`.
- `src/grading/` imports only its own folder and `wanakana` (rule `drills-grading-wanakana-only`; tests are exempt).
- `src/domain/exercises/`: `content.ts` (what is read from the release index), `keys.ts` (answer keys), `options.ts` (choices), `generate.ts`, `lesson-card.ts`, `canonical-json.ts`.
- `src/infra/exercise-spec-repo.ts` (raw SQL), `src/schema/tables.ts` (drizzle-kit only). The store's test is `packages/persistence/test/exercise-spec.test.ts`.

## Decisions (W08-2)
- Database rows come in no fixed order. Anything from the index that reaches a spec is sorted by content ID or text first, so a seed always gives the same spec and hash.
- Pools and near-meaning tables are built once per release index (`oncePerIndex`), on first use: about 0.25 s for words, 0.03 s for kanji.
- An option's ID is its content ID (kanji, or `ent_seq` as text), so a wrong pick names the confused item. The text is the keyword, or the first English gloss.
- A word's grade is the highest grade of its kanji; kanji outside the school list count as one extra grade. Two options never share an accepted meaning or a spelling.
- `rejects`: distinct meanings of other school kanji (E1) or common words (E5) that `forgivenMistakes` in `grading/meaning.ts` would forgive. The letter filter in `keys.ts` only saves time and may never drop one.
- "Same spelling" for `altValid`: the other entry's headword or alternative form equals this headword, forms marked `iK`, `io` or `sK` left out.
- Changing what a generator produces is safe: stored specs keep their own hash. Changing the shape needs a new `EXERCISE_SPEC_VERSION`.

## Decisions (W08-1)
- Blank raw text is `dont_know`. Non-blank text that normalises to nothing is `wrong`, and an empty key entry never matches. A response kind that does not fit the key is `wrong`.
- Readings: NFKC, all whitespace removed, WanaKana `toHiragana` with `convertLongVowelMark: false`, on both sides, so ー stays ー. Exact match only. `honn` gives ほんん and is wrong for ほん; IME-style input is W11-2.
- Readings in `accept` are `correct`; those in `altValid` are `alt_valid` (Q2). `accept` is checked first.
- Meanings: NFKC, lower case, text in (), [] and {} removed (kept if nothing else is left), apostrophes deleted, any other run of characters that are not letters or digits becomes one space, then one leading to/a/an/the dropped if something is left.
- Order for meanings: exact accept, then `rejects`, then typing mistakes. The closest accepted meaning wins, the first on a tie.
- Typing mistakes (Q1): the limit counts the characters without spaces of the normalised accepted meaning (0–4: 0, 5–8: 1, 9 or more: 2). The distance is unrestricted Damerau–Levenshtein over the normalised strings, spaces included. Digits must be equal: 1,000 is no slip for 10,000.
- Reading keys hold plain kana: the key builder removes the `.` and `-` of content readings (`い.きる`) first.
- The dependency-cruiser rule cannot see an npm package whose entry is under `dist/` (global `exclude`); `import-graph.test.ts` covers that.
- Long input: WanaKana overflows the stack on a few thousand characters. Texts over `MAX_COMPARED_LENGTH` (200), measured after normalising (for readings: after whitespace is removed), are compared exactly, without kana conversion or typing mistakes. Never cut off by raw length: padding must pass. No regex with quadratic backtracking.

## How to test
- `pnpm verify:affected` from the repo root. Tests are `src/**/*.test.ts` and `test/` (Vitest, fast-check for properties). `test/fixtures/release.json.gz` holds every school kanji and about 2,500 words; rewrite it with `node packages/drills/scripts/build-fixture.mjs` after a `release:build`, then update `test/__golden__/` with `vitest run -u`; the import rule is tested in test/boundaries/.
