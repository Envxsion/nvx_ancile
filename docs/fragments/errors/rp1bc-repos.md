## Branch tree and conflict resolution (RP1bc)
| Code | Status | Message / what to do |
|---|---|---|
| `repo.graph_changed` | 409 | "The branches moved while you were looking." / The tree starts again from the top so it matches what is there now. |
| `repo.no_such_commit` | 404 | "There is no such commit here." / It may have been rewritten or removed. Reload the tree. |
| `repo.no_conflicts` | 409 | "There is nothing waiting to be resolved." / A merge, rebase or stash that stopped on conflicts can be finished here. Nothing is half done now. |
| `repo.conflicts_open` | 409 | "N files are still in conflict." / Choose what to keep in each one, then continue. Nothing was written. The detail lists the files. |
| `repo.conflict_not_found` | 404 | "X is not in conflict." / It may have been resolved already. Reload the list of conflicts. |
| `repo.conflict_not_text` | 409 | "X cannot be shown side by side." / It is binary, not plain UTF-8 text, over 1.5 MB, a link, or deleted on one side. Choose mine or theirs for the whole file, or fix it in an editor and keep the folder's copy. |
| `repo.conflict_undecided` | 409 | "Choose for part N." / Every conflicting part needs a choice before the merge can finish. Nothing was written. |
| `repo.conflict_changed` | 409 | "X changed since you looked at it." / Nothing was written. Reload the file and choose again. |
