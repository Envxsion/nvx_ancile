## A run in its own folder (RP2a)
| Code | Status | Message / what to do |
|---|---|---|
| `worktree.not_found` | 404 | "That run has no separate folder." / It may have been discarded or tidied away. The branch, if it was kept, is still in your repository. |
| `worktree.running` | 409 | "That run is still working." / Stop it or wait until it has finished, then merge, keep or discard its work. |
| `worktree.gone` | 410 | "The folder for that run is not there any more." / If the drive is disconnected, reconnect it and try again. If the folder was deleted by hand, discard this run. |
| `worktree.unmerged` | 409 | "This run has N commits that are in no other branch." / Merge them first, or choose Keep to leave the branch as it is. Discard again with confirmation if you really want them gone. |
| `worktree.overlap` | 409 | "N files were changed here since this run started." / Review the files, then merge again and confirm. Git will stop and show you any real conflict. The detail lists the files. |
| `worktree.no_branch` | 409 | "Your folder is not on a branch." / Switch it to the branch you want this run merged into, then merge again. |
| `worktree.busy` | 409 | "A merge (or rebase, cherry-pick, revert) is half done in your folder." / Finish or abort it in the repository panel, then merge again. |
| `worktree.no_setup` | 409 | "There is no setup command to run." / Add one to .ancile/worktree.json in the project if you want one. |
| `worktree.git_failed` | 409 | "The separate folder could not be updated." / Nothing in your own folder changed. Try again, or work in the one folder. |
