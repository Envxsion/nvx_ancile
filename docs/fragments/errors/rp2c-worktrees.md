## A run in its own folder, the edge cases (RP2c)
| Code | Status | Message / what to do |
|---|---|---|
| `worktree.choose_target` | 409 | "Merge into main, where it started, or feature-x, where you are now?" / Your folder is on another branch than the one this run started from. Choose one on the card; your folder stays where it is either way. |
| `worktree.target_busy` | 409 | "main cannot be merged into from here." / The branch is probably open in another folder. Switch your folder to it and merge from there. |
| `worktree.nothing_to_continue` | 409 | "There is nothing to continue in a copy." / Another run is no longer writing in this folder, or this run was not sharing it. Carry on as you were. |
| `worktree.list_exists` | 409 | "This project already has a list." / Edit .ancile/worktree.json by hand. NVX Ancile never writes over it. |
| `worktree.bad_list` | 400 | "That list cannot be used." / Fix it and try again; the reason is in the message. Nothing was written. |
| `worktree.nothing_to_propose` | 409 | "There is no list to use." / Nothing in the project suggests one. Write .ancile/worktree.json by hand if you want one. |
