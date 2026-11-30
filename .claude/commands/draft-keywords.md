---
description: Draft English keywords for one 120-kanji packet and machine-check them
argument-hint: "<NNN>"
model: sonnet
---

Prompt version: 1. Draft keywords for packet `$ARGUMENTS` (three digits, for example `001`).

1. Read `content/authoring/packets/$ARGUMENTS.yaml` and nothing else under `content/`: no other packet, no source files, no web pages. If it is missing, stop and say to run `pnpm --filter @kizuna/pipeline authoring:packets`.
2. For each of its kanji, write our own keyword: one to three plain English words that fit the kanji's core sense, written in your own words.
   - Never use or recall commercial course keywords (WaniKani, Heisig, or similar). Do not look them up.
   - Do not copy a KANJIDIC meaning unchanged unless it really is the best keyword; then add `reason:` saying why.
   - A keyword must differ from the keyword of every other kanji and from the keyword of any of its own components.
3. Merge the drafts into `content/authoring/keywords.draft.yaml` (create it if absent), top-level `entries:` list. Read it first. Never change or remove an entry with `status: reviewed`; replace only `status: draft` entries. Keep entries sorted by code point.
4. Each entry has this shape, with the provenance filled in for every entry you write:

   ```yaml
   - kanji: 日
     keyword: sun
     reason: optional, only for an unchanged KANJIDIC meaning
     drafted_by: claude-code
     model: <your model ID>
     packet: "$ARGUMENTS"
     prompt_version: "1"
     date: <today, YYYY-MM-DD>
     status: draft
   ```

5. Run `pnpm --filter @kizuna/pipeline authoring:check`. For each flag on your entries (W_WORDS, W_DUPLICATE, M_COMPONENT_LEAK, W_PROVENANCE, W_COPIED_MEANING) fix the draft and re-run, at most three rounds. Leave remaining flags in the file; they go to the review sheet.
6. Report in at most five lines: kanji drafted, flags left, entries skipped because reviewed. Do not commit.
