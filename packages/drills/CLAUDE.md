# drills: rules for Claude

Session planning, exercises and grading (arch §2.2, §6). Spec digest: docs/specs/drills.md; grading also docs/specs/memory.md §4.3. So far only grading exists (W08-1).

## Public API
- `@kizuna/drills/grading` (`src/grading/index.ts`): the only entry `apps/web` may import. `@kizuna/drills` (`src/index.ts`) re-exports it.
- `grade(key, response)` returns `{ result, normalised, matched, typoTolerated }`. Pure, deterministic and total: any string gives a result, nothing throws. The browser uses it for instant feedback; the server's decision counts.
- Types `AnswerKey` (`meaning`, `reading`, `choice`), `AnswerResponse`, `GradeResult`, `GradedAnswer`. Key texts are raw; `matched` is the raw entry.
- `GRADER_VERSION`: change it with any change that can alter a result, WanaKana updates included (`wanakana` is pinned exactly).

## Layout
- `src/grading/`: `index.ts` (types, `grade`), `normalise.ts` (shared helpers), `meaning.ts`, `reading.ts`.
- `src/grading/` imports only its own folder and `wanakana` (rule `drills-grading-wanakana-only`; tests are exempt).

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
- `pnpm verify:affected` from the repo root. Tests are `src/**/*.test.ts` (Vitest, fast-check for properties); the import rule is tested in test/boundaries/.
