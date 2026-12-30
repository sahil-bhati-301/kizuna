---
description: Write a checkpoint for the current WP (WIP commit, Checkpoint section, STATUS row) so the next session resumes without exploring
argument-hint: "[reason: owner-stop | 3-strike]"
model: sonnet
---

Write a checkpoint for the work package on the current branch. Reason: $ARGUMENTS (default: owner-stop).

1. Identify the WP id: from the branch name (`wp/Wnn-k-<slug>`), or, on any other branch such as a cloud session branch, from the WP this session has been working on. If neither is clear, ask the owner which one. On `main`, create `wp/<id>-<slug>` first.
2. Commit everything on the branch and push it: `git add -A && git commit -m "wip(Wnn-k): checkpoint, <reason>"` then `git push -u origin HEAD`. Record the short SHA. Keep this message format exactly: `/wp` searches for it.
3. Overwrite the `## Checkpoint` section of `docs/plan/wp/<id>.md` using template A.1, written for a reader with no context:
   - `Written: <timestamp> · Reason: <reason>`
   - `Branch: <branch> · Checkpoint commit: <sha> (pushed)`
   - `Loop step:` spec-tests | implement | review | fix | full-verify | pr
   - `Criteria done: … · Remaining: …`
   - `Half done:` file, function, what exists, what is missing
   - `NEXT ACTION:` one imperative sentence, the first thing the next session does
   - `Verify state:` failing tests and whether that is expected
   - `Decisions this session:`, `Tried and rejected (do not retry):`, `Open questions:`
4. Set the WP's row in `docs/plan/STATUS.md` to `⏸ paused (<reason>) · resume: /wp <id>`.
5. Commit the two doc changes as a second commit, `wip(<id>): checkpoint notes`, and push. Do not amend: the first commit is already pushed. Check that `git status` is clean and the push succeeded.
6. Reply with three lines: the checkpoint commit SHA, the NEXT ACTION, and how to resume (`/wp <id>` in a new session). Then end the session.
