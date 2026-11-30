# Keyword authoring

Keywords are our own words, drafted in Claude Code sessions and reviewed by the owner (pipeline.md §8.7). Commercial course keywords (WaniKani, Heisig) are never used.

| File | What | Made by |
|---|---|---|
| `packets/NNN.yaml` | 120 Jōyō kanji per packet in frequency order: KANJIDIC2 meanings, components (with keywords where drafted), up to three common words | `authoring:packets` |
| `keywords.draft.yaml` | Drafts with provenance (`drafted_by`, `model`, `packet`, `prompt_version`, `date`, `status`) | `/draft-keywords NNN` |
| `keyword-review.csv` | Unreviewed drafts for the owner, empty `decision` column | `authoring:sheet [batch]` |

Commands (all `pnpm --filter @kizuna/pipeline <name>`; run `pnpm --filter @kizuna/content build` first):
- `authoring:packets`: rewrites all packets; the same sources give identical bytes.
- `authoring:check`: flags drafts, never drops them; exits 1 if any are flagged. Flags: `W_WORDS` (not one to three English words), `W_DUPLICATE`, `M_COMPONENT_LEAK` (equals a component's keyword), `W_PROVENANCE`, `W_COPIED_MEANING` (a KANJIDIC2 meaning kept without `reason`).
- `authoring:sheet [batch]`: up to 120 unreviewed drafts per batch (default 1).

Review: the owner sets `status: reviewed` on accepted entries. A later `/draft-keywords` run never overwrites a reviewed entry. Loading drafts into `item_keyword` is W03-5.
