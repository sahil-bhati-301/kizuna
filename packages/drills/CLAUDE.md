# drills: rules for Claude

Session planning, exercises and grading (arch §2.2, §6). Spec digest: docs/specs/drills.md; grading also docs/specs/memory.md §4.3. So far: grading (W08-1), the exercises E1, E4 and E5 (W08-2), planning and starting a session (W08-3), saving answers and completing (W08-6), choosing by time, speed and workload (W09-1), repeats as practice (W09-5), the order of a session (W09-2), rules checked with random learners (W09-3), the card of a new word (W10-7), teaching an item again (W10-5), the order of new kanji (W10-1), words in turn with kanji (W10-2), skipping a known kanji (W10-6), fair marking of typed answers (W11-5), rules inside a running session (W11-1).

## Public API

- `@kizuna/drills/grading` (`src/grading/index.ts`) and `@kizuna/drills/session` (`src/session/index.ts`): the only entries `apps/web` may import. `@kizuna/drills` (`src/index.ts`) re-exports both.
- `drills/session` (W11-1), for the session screen and `sim`: `SessionStep`, `REPEAT_AFTER`, `returns(step, correct)`, `putBack(missed, rest, isRelated?)`, `paceNext({ waiting, recent, shown, lastWasEasier, isRelated })`. All pure. The caller says what is related.
- `grade(key, response)` returns `{ result, normalised, matched, typoTolerated }`. Pure, deterministic and total: any string gives a result, nothing throws. The browser uses it for instant feedback; the server's decision counts.
- `kanaWhileTyping(text)`: what a reading field shows after a key was typed. Romaji becomes hiragana as in `grade`; what waits for a vowel at the end (`k`, `n`, `nn`, `tch`) stays. The field (W11-2) must use it, never WanaKana's `IMEMode`.
- Types `AnswerKey` (`meaning`, `reading`, `choice`), `AnswerResponse`, `GradeResult`, `GradedAnswer`. Key texts are raw; `matched` is the raw entry.
- `GRADER_VERSION`: change it with any change that can alter a result, WanaKana updates included (`wanakana` is pinned exactly).
- `generateExercise(ix, { type, input, itemId }, rng)` returns an `ExerciseSpec` (schema in `contracts`); `buildLessonCard(ix, kanji)` a `LessonCard`; `buildWordCard(ix, itemId)` a `WordCard`. All pure. `ExerciseUnavailableError`: the release lacks the item, its meanings or enough wrong choices.
- `putSpecs(tx, specs)` stores specs once each and returns their hashes in the order given; `hashSpec(spec)` is SHA-256 over canonical JSON. Server only. Call `putSpecs` once per transaction (lock order).
- `selectItems({ known, fresh }, config, now)` returns `{ items, workload }`: which items a session takes, with reason, inputs and planned seconds. Pure, for all six facets, without a content release. `known` holds every trace, due or not; `fresh` the new items in order, without known ones.
- `planSession(snapshot, content, config, now, seed)` is pure: `selectItems`, then the generators, then `sequence`. `SessionPlan.workload` (forecast, limit, speeds, `catchUp`) is absent in `planner-0` plans and not in the API. `PLANNER_VERSION`: change it with any change that can alter a plan.
- For `sim` only: `BRAKE_SHARE`, `EXERCISE_TYPE`, `LEARNING_RECALL`, `LESSON_CARD_SECONDS`, `isPractice`. `WORD_CARD_SECONDS` and `RETEACH_AFTER_DAYS` are exported too.
- `defaultTrack(ix)`: the order of new kanji, with lesson places and look-alikes; pure, made once per index, throws on a loop in the parts. `offerNew(unmet, notYetYoung)`: which may start now. The pipeline (snapshot) and `sim` use them too.
- `curriculumWords(ix)`: the words of a release, the most frequent first; `isCurriculumWord(ix, word)` is the rule to pass to `kanjiMastery`. `waitingWords`: which may start now; `offerWords`: their new items, after what is missing of started words. The pipeline (snapshot) and `sim` use them too.
- `sequence(items, seed)` returns the exercise IDs in the order to show them. Pure; it knows nothing of the release or the traces.
- `startSession(tx, deps, learner, { idempotencyKey, mode, budgetMinutes? })` returns `{ session, nextReviewAt }`; `getSession(tx, now, id)`. Server only, on the caller's `UserTx`. `learner` comes from `account.getStudySettings`: `apps/server` passes it in.
- `submitAnswers(tx, deps, learner, sessionId, answers)` returns `{ outcomes, events }`; `completeSession(tx, deps, learner, sessionId)` returns `{ completedAt, summary, event }` (`event` null on a repeat). The caller emits the events in the same transaction. `judge` is the pure verdict on one answer.
- `markKnown(tx, { clock, newId, content }, learner, kanji)`: "I already know this" (W10-6). `NotFoundError` for what is no school kanji of the release, `ConflictError` once it was started in a lesson.
- `sessionRepo` (every method in `isolationRegistry`).

## Layout

- `src/grading/`: `index.ts` (types, `grade`), `normalise.ts` (shared helpers), `meaning.ts`, `reading.ts`, `spelling.ts` (the list of British and American spellings).
- `src/grading/` imports only its own folder and `wanakana` (rule `drills-grading-wanakana-only`; tests are exempt).
- `src/session/`: `step.ts`, `put-back.ts`, `pace.ts`. Imports only its own folder, no package (rule `drills-session-own-folder-only`; tests are exempt).
- `src/domain/exercises/`: `content.ts` (what is read from the release index), `keys.ts` (answer keys), `options.ts` (choices), `generate.ts`, `lesson-card.ts`, `word-card.ts`, `canonical-json.ts`.
- `src/infra/exercise-spec-repo.ts` (raw SQL), `src/schema/tables.ts` (drizzle-kit only). The store's test is `packages/persistence/test/exercise-spec.test.ts`.

## Decisions (W11-1)

- A second try on the spot (`attempt` 2 or more) is practice in every state (`isPractice`): the first answer, `alt_valid`, has already counted as missed. Only `n_eff` takes note of it.
- After a second try the question comes back like any missed one, also if the second try was right (Q1a): a new word leaves Learning only with a right first answer.
- Pacing (Q2a): with fewer than 70% of the last 8 first showings right, `paceNext` brings the easiest ready review to the front, at most every second question. The two easiest stay for the end. It never separates a card from its question, and never brings a question closer than five others to a related one, shown or waiting; taking one out can still shorten a gap behind it by one. Call it only after feedback.
- `planner-10`: `PlannedItem.recall` is what `sequence` gets; nothing else in a plan changed. It is part of `textsSha256` in the golden plans, rounded to four decimals, so that it is the same with every version of Node.

## Decisions (W11-5)

- `grading-2`, and `planner-9` because `rejects` changes the hashes of specs.
- ん is typed `n`, `nn` or `n'`. Before a vowel or `y` the last `n` belongs to the next kana: `onna` and `onnna` are おんな, `honnya` is ほんにゃ (ほんや is `hon'ya`). `tch` is っち. づ is `du`, ぢ is `di`; `zu` is only ず (Q3a). Marking and `kanaWhileTyping` share this rule in `reading.ts`, which also drops spaces and turns katakana into hiragana.
- Order for meanings: exact, other spelling, `rejects`, plural or singular, typing mistakes.
- Spellings: whole words, also inside longer meanings. In a pair, neither spelling may be another word too, so metre/meter, tyre/tire and practise/practice stay out. A word that is an American spelling in one pair is never a British one in another (tested).
- Plurals: -s, -es (only after s, x, z, ch, sh, o) and -ies, both ways, for meanings of one word without digits; the singular has 3 letters or more.
- Typing mistakes are counted in both spellings and the better result counts. So a text and its other spelling always get the same result, and one of them in `rejects` is enough.

## Decisions (W10-6)

- `planner-8`: a kanji whose trace has the source `self_report` uses up no daily limit and takes no turn against the words. Plans without such a kanji are the same as before.
- Nothing about skipping is stored with a session. `skippedBy(traces)` works it out: `NEW` in the plan, and a `self_report` trace now. So `getSession` leaves the kanji out in every open session, on every device; the stored plan stays as it is, and late answers to it are still saved.
- `kanjiSkipped` in the summary counts these; `kanjiStarted` leaves them out, also with an answer from another tab. Older summaries get 0. The event `SessionCompleted` has no such number.

## Decisions (W10-2)

- `planner-7`: new items come in turns of one kanji or one word, with all its items or none. A word goes first if more kanji than words started on the latest day on which something started, so days with room for one new thing alternate.
- The first turn that does not fit ends the new items. Skipping it would let the cheaper kind (a kanji adds one item to the coming week, a word two) take the room every day. Only a turn that costs more than the whole session takes its kind out.
- `newPerDayMax` counts new kanji only. A word needs a stability of 3 days (`SnapshotTrace.stability`) for the meaning of each kanji, once: later it stays.
- A word that lacks one of its two questions in the release is not offered.
- `wordsStarted` in the summary needs the word's card in the plan, so completing a half-started word does not count. The event `SessionCompleted` has no such number.

- `BRAKE_SHARE` went from 0.45 to 0.35: words add more reviews, and with 45% the backlog after a week away took more than the three study days that the workload gate allows. Figures: ADR-0002, update of W10-2.

## Decisions (W10-1)

- `PLANNER_VERSION` is `planner-6`. `domain/curriculum.ts` has the rules: frequency rank, each kanji after its parts of every depth, lessons of 5 to 8 around one part, looking at most 30 kanji ahead.
- `LOOK_ALIKE_SCORE` is 0.9: 13 pairs in release 0.1.1. Below it come nine pairs with 斗 (0.70 to 0.75), then about 2,800 with exactly 2/3, "one part of two the same", which mixes 持/待 with 仮/伝. More pairs: add them by hand to `content/relations/visual-curated.yaml`, not by lowering the limit.
- In a session, a kanji waits if a look-alike is known with stage `learning`, or comes before it among the unmet ones. A kanji that waits does not hold back those built from it.
- `PlannedItem.lesson` is on `NEW` items only. The answer key for a typed meaning is made once per index (it took most of the time of a plan).

## Decisions (W10-5)

- `planner-5`: a due item with `missedDays` of 3 or more (`RETEACH_AFTER_DAYS`) is taught again: reason `RETEACH`, the card, the choice, then the typed question (`context`: no choice). Its place among the due items, its schedule and `isPractice` are as for any review.
- One card for each kanji or word, paid by the first of its items taken; it also counts in the catch-up sum and the forecast. A word taught again has `wordCard` on the first `RETEACH` item in `order`, not on an ordinary review asked earlier, where it would give the answer away.
- No choice in the release: `planSession` plans the item as an ordinary review.
- `submitAnswers` writes one `lesson` exposure for each kanji or word taught again, with the first saved answer to one of its `RETEACH` items, at the session's `startedAt`. The session lock makes it once.

## Decisions (W10-7)

- `planner-4`: plans without words are the same as before.
- A new word is one with no trace in the `known` of `selectItems`, facet and due date aside. Its card costs 10 s once, on the first item taken. `PlannedItem.wordCard` goes on one item, the one asked first in `order`, so it is chosen after `sequence`; the key is absent elsewhere.
- Kana forms marked `ik` or `sk` are neither `accept` nor `altValid`; `ok`, `rk` and `gikun` are, and the main form always is. `GRADER_VERSION` stays: grading is the same.
- An E5 prompt has a `reading` when another entry has the same spelling, common or not. "Common only" would miss the owner's example 生物: なまもの is not marked common. In release 0.1.1 this adds only 22 words to 452.
- The reading is optional, so `EXERCISE_SPEC_VERSION` stays 1 and stored specs stay valid.
- The word card shows up to three meanings, and each kanji once in the order written; one without a keyword or meaning is left out.

## Decisions (W09-2)

- `planner-3` added `SessionPlan.order`, which holds every exercise ID once. Older plans have no `order`; the client shows them item by item. `items` stay in the order chosen (due, then new).
- Related: exercises of one kanji or word, or of a word and a kanji in it. Two words with a common kanji are not.
- What wins, in this order: a choice before its typed exercise; the largest smallest gap between related exercises, up to 5; the easiest reviews first, last, second and second-last; then the middle (typed as soon as its gap allows, new items evenly spread, reviews drawn from the seed with kinds mixed).
- `sequence` searches place by place and counts steps, never time. Up to 10 exercises it has no limit, so gap and ends are the best possible; above that it may settle for less. Changing a limit can change plans: new `PLANNER_VERSION`.
- Recall in the order: 0.7 in Learning, null for a new item.
- Reasons: a new word is `CONTEXT_UNLOCK` and has no lesson card (its card is `wordCard`, W10-7). `RELEARN` is the client's own and never in a plan.

## Decisions (W09-5)

- A `repeat` (the question was already answered in this session) of an item that had graduated when the session was planned is practice: saved, but it does not change the schedule (Q1a). In Learning and for new items every typed answer counts.
- `isPractice` uses only the answer's flags (`repeat`, and `attempt` since W11-1) and `PlannedItem.graduated`, never the trace as it is now, progress or earlier answers, so the order of arrival does not matter.
- `graduated` is absent in `planner-0` and `planner-1` plans, which means false. The API passes it on since W11-2, for "Why this?". Progress and the summary count practice like any answer.

## Decisions (W09-1)

- Cost: the answer times × (2 − chance of a right answer), plus 20 s for a lesson card (a word card: W10-7). The chance is the recall, or 70% in Learning and for new items (Q3a). Speeds are the learner's own, else typed 7 s and choice 4 s. A plan fills at most 88% of the session's time.
- Daily capacity: the daily goal, or 200 typed E1 answers for "clear all due"; never the time of this one session.
- Brake (Q1a): new items stop before the expected review time a day over 7 learning days, today included, reaches 35% of the capacity (`BRAKE_SHARE`; 45% until W10-2). The simulation can set another value with `PlannerConfig.brakeShare`; the app never does. The forecast comes from one small table per facet (`weekOf`), so it is O(traces).
- Catch-up: due work above twice the capacity means no new items, and graduated items with recall of 50% or more go first.
- What the release lacks is taken out before choosing. If a chosen item turns out to have no exercise (no meanings), `planSession` chooses again without it, with a fresh RNG from the same seed. A kanji started today still uses up the daily limit.

## Decisions (W08-6)

- `attempt` is the try within one showing. An exercise shown again later in the session starts at 1 again, so a new kanji missed once can still graduate (Q1a); 2 or more is a second try on the spot, which is practice (W11-1).
- The first try is the earliest answer by clamped time, not the first to arrive, so the order of batches does not matter. It counts only without help.
- Answers are accepted for 28 days (`GoneError`), also after completion: then progress moves but the summary does not (Q2a). Completing works for 7 days (`ConflictError`), also with no answers.
- `alt_valid` is saved as wrong with the class `R_ALT_VALID`. NUL characters are dropped before storing.
- A key that belongs to an answer about another item is `rejected` (`key_reused`). The same key for another exercise of the same item is a `duplicate`.
- A rejected answer saves nothing, not even the start of a new kanji.
- "Graduated" means the answer moved the item out of Learning, whatever its stage: after a miss the stage can still be `learning`.
- Locks: the session row, new traces, then the order of `recordReviews`.

## Decisions (W08-3)

- Due means `reviewAt <= now` (Q1a). `OVERDUE`: the second learning day after `reviewAt` has begun.
- Items are taken in order until one does not fit; later ones never fill the gap, so new kanji appear only when everything due is in the plan.
- A session holds at most 200 items.
- The daily limit counts kanji `meaning` traces created since the current learning day began.
- A new kanji has `traceId: null`: its trace starts with the first answer (Q2a, W08-6). Trace IDs stay on the server.
- `planSession` leaves out facets without an exercise (readings, recognition).
- `expired` is not stored: it is an active session older than 7 days (`domain/windows.ts`). Its key still returns it.
- Two requests with one key: the second waits on the unique key, then reads the first one's session. `putSpecs` runs before the session insert in both, so they cannot deadlock.

## Decisions (W08-2)

- Database rows come in no fixed order. Anything from the index that reaches a spec is sorted by content ID or text first, so a seed always gives the same spec and hash.
- Pools and near-meaning tables are built once per release index (`oncePerIndex`), on first use: about 0.25 s for words, 0.03 s for kanji.
- An option's ID is its content ID (kanji, or `ent_seq` as text), so a wrong pick names the confused item. The text is the keyword, or the first English gloss.
- A word's grade is the highest grade of its kanji; kanji outside the school list count as one extra grade. Two options never share an accepted meaning or a spelling.
- `rejects`: distinct meanings of other school kanji (E1) or common words (E5) that `forgivenMistakes` or `numberFormsOf` in `grading/meaning.ts` would forgive (W11-5). Another spelling of an accepted meaning is never one. The letter filter in `keys.ts` only saves time and may never drop one.
- "Same spelling" for `altValid`: the other entry's headword or alternative form equals this headword, forms marked `iK`, `io` or `sK` left out.
- Changing what a generator produces is safe: stored specs keep their own hash. Changing the shape needs a new `EXERCISE_SPEC_VERSION`.

## Decisions (W08-1)

- Blank raw text is `dont_know`. Non-blank text that normalises to nothing is `wrong`, and an empty key entry never matches. A response kind that does not fit the key is `wrong`.
- Readings: NFKC, all whitespace removed, WanaKana `toHiragana` with `convertLongVowelMark: false`, on both sides, so ー stays ー. Exact match only. Romaji `n` and `tch` have our own rule (W11-5).
- Readings in `accept` are `correct`; those in `altValid` are `alt_valid` (Q2). `accept` is checked first.
- Meanings: NFKC, lower case, text in (), [] and {} removed (kept if nothing else is left), apostrophes deleted, any other run of characters that are not letters or digits becomes one space, then one leading to/a/an/the dropped if something is left.
- Order for meanings: see W11-5. Among typing mistakes the closest accepted meaning wins, the first on a tie.
- Typing mistakes (Q1): the limit counts the characters without spaces of the normalised accepted meaning (0–4: 0, 5–8: 1, 9 or more: 2). The distance is unrestricted Damerau–Levenshtein over the normalised strings, spaces included. Digits must be equal: 1,000 is no slip for 10,000.
- Reading keys hold plain kana: the key builder removes the `.` and `-` of content readings (`い.きる`) first.
- The dependency-cruiser rule cannot see an npm package whose entry is under `dist/` (global `exclude`); `import-graph.test.ts` covers that.
- Long input: WanaKana overflows the stack on a few thousand characters. Texts over `MAX_COMPARED_LENGTH` (200), measured after normalising (for readings: after whitespace is removed), are compared exactly, without kana conversion or typing mistakes. Never cut off by raw length: padding must pass. No regex with quadratic backtracking.

## How to test

- `pnpm verify:affected` from the repo root. Tests are `src/**/*.test.ts` and `test/` (Vitest, fast-check for properties). `test/fixtures/release.json.gz` holds every school kanji with its parts and look-alikes, and about 2,500 words; rewrite it with `node packages/drills/scripts/build-fixture.mjs` after a `release:build`, then update `test/__golden__/exercises.json` with `vitest run -u` and the golden plans as below; the import rule is tested in test/boundaries/.
- `test/planner.property.test.ts` (W09-3) checks every rule of a plan with random learners, once through `planSession` and once through `selectItems` and `sequence` with every facet and new words. It works the rules out again, so a changed rule must be changed there too. A failure starts with the command that repeats it; run that directly, because turbo strips the variables. `DRILLS_PROPERTY_RUNS=1000` searches longer.
- `test/learners.ts` makes the learners: every trace is a history of answers run through `memory`. New kinds of learners go there.
- `test/__golden__/track.json` holds the first 20 lessons; after a wanted change, `vitest run -u` and read them.
- Golden plans (`test/__golden__/plans.json`, six named learners) cannot be updated while `PLANNER_VERSION` and the release stay the same. After a version change: `UPDATE_GOLDEN=1 pnpm --filter @kizuna/drills exec vitest run test/planner.test.ts -t golden`.
