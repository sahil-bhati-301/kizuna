# Glossary

Every term and shorthand this project uses, in plain words.

## How the work is organised

- **WP (work package):** one small, clearly defined piece of work, like "build the learning-day rules". Each has its own file in `docs/plan/wp/` describing exactly what to build.
- **W06-2:** a WP's name. "W06" means week 6 of the plan; "-2" means it is the second piece of that week.
- **Phase:** a big stage of the project made of several weeks.
- **Gate:** a checkpoint at the end of a phase where the owner decides whether the work is good enough to move on. "Gate 0" was the first.
- **Tier A / B / C:** how risky a piece of work is.
  - **A:** the most important and delicate (memory scheduling, logins, payments, privacy). Tests are written first and it gets the strongest review.
  - **B:** normal work with a normal review.
  - **C:** screens and wording, checked with screenshots and by the owner.
- **Size S / M / L:** how big a piece of work is. S is half of an M; L is large and usually split into smaller pieces.
- **M-eq (M-equivalent):** a unit for measuring work. One M-size piece is 1 M-eq; an S-size piece is 0.5. Used to plan how much fits in a week.
- **Capacity:** how many M-eq of work fit into one week of the usage allowance.
- **Calibration:** comparing guessed effort with real effort, so the next week's plan is more realistic.
- **OPEN-Q (open question):** a decision the plan does not answer, written down for the owner to decide.
- **Owner tasks (O-6, O-12, …):** jobs only the owner can do, like creating accounts, buying a domain or checking licences. The number is just a label.
- **Backlog:** a list of ideas and small problems to deal with later (`docs/plan/backlog.md`).
- **Retro (retrospective):** a weekly look back at what went well and what to change.
- **Handoff:** notes at the end of a WP telling the next piece of work what it needs to know.
- **Actuals:** what the work really cost compared with the guess.
- **Checkpoint:** a save point if work has to stop halfway, so the next session can pick it up.
- **STATUS.md:** the one-page summary of where the project is right now. Every session reads it first.
- **Deviation:** anything done outside what the WP said, written down so the owner knows.
- **3-strike rule:** if the same problem survives three attempts to fix it, stop and write a note.
- **ADR (Architecture Decision Record):** a short document recording an important decision and why it was made.

## The helpers (bots)

- **Conductor:** the main Claude session in the chat. It reads the plan, hands work to helpers and reports to the owner.
- **Subagent:** a helper bot started for one job. It works, reports back and stops.
- **Spec-tester:** writes the tests first, before any code exists, from the rules in the plan.
- **Implementer:** writes the code that makes those tests pass. "implementer-core" is the version for Tier A work.
- **Reviewer:** a fresh bot that reads the finished work to spot mistakes.
- **Must-fix / should-fix / nit:** how serious a review comment is: it must be fixed, it is better fixed, or it is very minor.
- **Opus / Sonnet / Haiku:** Claude models. Opus is the strongest and most expensive, Sonnet is in the middle, Haiku is fast and cheap.

## The usage allowance

- **Budget / light:** a traffic light for how much of the Claude allowance is used. Green: normal. Amber: slow down and use cheaper models. Red: stop.
- **Weekly % / 5h %:** how much of the weekly and the 5-hour allowance is used.
- **Line:** where weekly usage "should" be on a given day. Being under the line is good.
- **/usage, /budget, /wp, /checkpoint:** chat commands to check usage, record usage, start a piece of work and save progress.

## Code and checking

- **Repository (repo):** the project's folder of code and documents, stored on GitHub.
- **Commit:** a saved snapshot of changes, with a short message saying what changed.
- **Push:** sending commits from the computer up to GitHub.
- **Branch:** a separate copy of the code where work happens without touching the main version.
- **main:** the main, official version of the code.
- **PR (pull request):** a request to add a branch's work into main. The owner reviews it and presses "merge".
- **Merge:** accepting a PR, so its work becomes part of main.
- **CI (continuous integration):** GitHub automatically running the checks on every PR.
- **verify:** the project's command that runs all checks: tests, lint, typecheck and boundary rules.
- **Green / red:** all checks passed, or something failed.
- **Test:** a small piece of code that runs part of the app and checks the answer is right.
- **Test suite:** the full set of automatic tests (about 1,200).
- **Golden test:** a test with a hand-checked list of exact right answers.
- **Property test:** a test that tries thousands of random cases and checks a rule always holds, like "every moment belongs to exactly one learning day".
- **Flaky test:** a test that sometimes fails for no real reason, usually because a computer was slow.
- **Lint / linter:** a checker that reads code without running it and flags likely mistakes, risky habits and the project's own rules, like a spelling and grammar checker for code. The name comes from the fluff a lint roller picks off clothes.
- **ESLint:** the linter this project uses.
- **Formatter (Prettier):** fixes only layout (spacing, line breaks) so all code looks the same.
- **Typecheck:** a reading-only check that each piece of data is the right kind, such as a number where a number is expected.
- **Boundaries / dependency rules:** checks that each part of the code only talks to the parts it is allowed to.

## How the app is built

- **Module / package:** one self-contained part of the app, like `memory` (review scheduling), `content` (kanji data) or `account` (users and settings).
- **Domain:** the pure "rules" code inside a module. It does no saving, no internet and no clock reading, which makes it easy to test.
- **Server / API:** the program on the internet that the app talks to.
- **Worker:** a background program that does follow-up jobs.
- **Database / PostgreSQL / Postgres:** where all data is stored.
- **Migration:** a step-by-step change to the database's structure.
- **RLS (row-level security):** a database rule that makes sure each learner can only see their own data.
- **Outbox:** a safe "to-do list" in the database for follow-up jobs, so nothing is lost if a server crashes.
- **Docker / dockerd:** a tool that runs a throwaway database for testing.
- **Development / staging / production:** the copy being built on a development machine, the private practice copy online, and the real live app.

## Learning terms

- **FSRS:** a well-known method for deciding when a flashcard should come back for review.
- **Retention:** how likely a learner is to still remember a card when it comes back. 0.90 means 90%.
- **Facet:** one way of testing a kanji, for example "meaning" (海 → sea) or "context" (海外 → かいがい).
- **Learning day:** the learner's own "day" for counting reviews and streaks. It starts at 4 am local time by default, not at midnight.
- **Planner:** the part (week 9) that decides what each learner does each day.
- **Workload gate:** a check that the daily amount of review is not too much. It fails until the planner exists.
- **Simulator / sim:** fake learners used to test scheduling before real people use it.
- **Engagement:** streaks and progress tracking (week 14).
- **Content pipeline:** the program that turns public dictionaries into the app's kanji data.
- **Licence:** the rules a data source sets for using its data, such as giving credit.
