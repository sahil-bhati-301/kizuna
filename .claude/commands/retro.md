---
description: Friday retro (Sonnet). Fills in the retro, rewrites STATUS.md, updates the roadmap. Usage: /retro <Wnn>
argument-hint: <week id, e.g. W00>
model: sonnet
---
Run the retro for week `$ARGUMENTS`.
1. Read docs/plan/weeks/$ARGUMENTS.md and each WP file's Actuals section.
2. Append the "## Retro" section to the weekly file using template A.3 (development-plan Appendix A): planned vs finished WPs, sessions, strikes, must-fix counts, merged state.
3. List carry-overs, what slowed the week, and at most 2 changes for next week.
4. Rewrite docs/plan/STATUS.md (60 lines at most) for the new week.
5. Update docs/plan/roadmap.md: tick finished weeks, mark carry-overs.
6. Move any should-fix items recorded in WP Handoffs into docs/plan/backlog.md.
