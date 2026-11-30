## Repository workspace (RP1a)
| Code | Status | Message / what to do |
|---|---|---|
| `repo.sync_nothing` | 409 | "There is nothing to sync." / The reason is in the hint: no remote, not on a branch, or a merge or rebase half done. Finish or abort it, or add a remote. |
| `repo.force_not_offered` | 409 | "A force push is not offered for this branch." / It is only offered after NVX Ancile itself rewrote the branch and it has diverged from the remote. Pull the remote commits in, then push. |
| `repo.no_such_branch` | 404 | "There is no branch called X." / Pick one from the list of branches. Fetch first if it only exists on the remote. |
| `repo.no_merge` | 409 | "There is no merge to abort." / A merge that stopped on conflicts can be aborted. Nothing is half done here. |
| `repo.undo_unavailable` | 409 | "That commit cannot be undone." / Only the top commit that is not pushed can be undone; the reason says which rule it broke (pushed, a merge commit, the first commit, a merge in progress, a detached head). |
| `repo.switch_conflict` | 409 | "Your changes clash with X." / Nothing was moved: your changes are back where they were. Commit them, or choose Leave them here, then switch. |
| `repo.stash_gone` | 404 | "Those changes are no longer kept here." / They may have been brought back already. Check `git stash list` in a terminal. |
| `repo.patch_unsupported` | 409 | "That file goes in whole." / A binary file, a deleted file, a changed file mode, a file that is not plain UTF-8 text, or a diff too large to read goes in whole: stage the file. |
| `repo.diff_changed` | 409 | "The file changed since you looked at it." / Nothing was staged. Reload the diff and choose again. |
| `repo.nothing_to_stage` | 409 | "There is nothing to stage in this file." / The file may have changed. Reload the changes and look again. |
| `repo.bad_selection` | 400 | "That part of the file cannot be staged." / Choose added or removed lines (not the lines around them) of a part that exists, and stage a part that ends a file with no final newline as a whole. |
| `repo.push_findings` | 409 (an ask for the assistant's push) | "N things to check before pushing." / The commits to push hold what looks like a secret or a file over 50 MB. The detail names the files, never the value. Remove it from the commits, or push anyway if it is meant to be shared. |
| `repo.push_unchecked` | an ask (critical) | "The commits to push could not be checked for secrets and large files." |
