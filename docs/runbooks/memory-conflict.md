# Runbook: a memory conflict

**You see:** saving a memory file shows "This memory file changed while you were editing", with both versions side by side.

## Why it happens

You opened `USER.md` and started editing. Meanwhile Ancile learned a preference and committed it to the same file. When you save, Ancile tries a three-way merge (`git merge-file`) between the version you started from, yours, and the current one:
- If your edits and Ancile's don't touch the same lines, the merge is automatic and you never see this.
- If they overlap, you choose.

## Resolve it in the app

The conflict view has three panes: **yours**, **current**, and **result**.

1. For each highlighted block, choose yours, theirs, or both, or edit the result directly.
2. Press **Save merged**. This creates a normal commit authored by you, with the message `memory: resolve conflict in USER.md`.

Nothing is lost either way. Both versions stay in the file's history, and **Revert** can bring either back.

## One entry instead of a whole file

**You see:** "This entry changed while you were editing it" (or "…before you moved it", "…before you removed it") on one entry in Memory → Files, with two cards: **Saved meanwhile** and **Your edit**.

Editing, moving or removing a single entry compares what you saw with what the file says now, entry by entry, so a change somewhere else in the file never gets in the way. It only stops you when that entry's own wording moved.

- **Keep your wording** saves yours over it (the same call, from the wording now in the file).
- **Keep theirs** drops your edit; nothing is written.
- Both wordings stay in the file's history either way, and **Undo** (or **Revert** in History) brings back either.
- If a suggestion in the inbox says the entry changed since it was suggested, its card now shows how the entry reads today. Keep it to replace that, or turn it down.
- "That entry is no longer in this file" means its key is not there any more. A line with no `m:` trailer is known by its words, so rewording it in the file makes it a different entry. Reload the file; what you typed stays in the box.

## Resolve it by hand

```bash
cd data/memory
git log --oneline -5 -- USER.md      # see who changed what
git diff HEAD~1 -- USER.md
$EDITOR USER.md                      # make it right
git commit -am "memory: resolve conflict in USER.md"
```

Ancile re-indexes on its next check (within seconds).

## If the repository itself is broken

If Diagnostics reports `memory.repo_corrupt`, or `git status` in `data/memory` errors, follow [restore-backup.md](restore-backup.md).
