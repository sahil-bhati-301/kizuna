---
description: Run or resume one work package end to end. Usage: /wp <WP-id>
argument-hint: <WP-id, e.g. W07-2>
model: sonnet
---
The work package is `$ARGUMENTS`. Its file is docs/plan/wp/$ARGUMENTS.md.
1. Read docs/plan/STATUS.md and that WP file only.
2. Look for a saved checkpoint, because it may exist only on the branch where the work stopped: run `git fetch origin '+refs/heads/*:refs/remotes/origin/*'`, then `git log --remotes -1 --format='%h %D' --grep='^wip($ARGUMENTS): checkpoint'` and `git branch -r --contains <that sha>`. Ignore it if this WP is already merged (its Handoff on `main` is filled in). If there is one: read the Checkpoint section from that branch (`git show origin/<branch>:docs/plan/wp/$ARGUMENTS.md`). Continue on that branch if this session may push to it; otherwise run `git merge origin/<branch>` into this session's own branch. The checkpoint commit must be in `git log` (if not, reconcile first). Continue at the recorded loop step, giving the checkpoint to the agent as its brief. If there is none: check the dependencies are merged and create the branch (a cloud session stays on the branch it was given).
3. Tier A: run spec-tester, then implementer-core. Tier B/C: run implementer. Pass file paths and anchors; never paste file contents.
4. When green: Tier A/B → reviewer (Opus for A, Sonnet for B); send must-fix items to the same implementer via SendMessage. Tier C → ui-verifier.
5. Run the full `pnpm verify`. Open the PR with .github/pull_request_template.md.
6. Fill in the WP Handoff and Actuals, clear the Checkpoint section, update STATUS.md. Stop.

If the owner asks to stop at any step: tell running subagents to return, then run /checkpoint and stop.
