## The lab composer (LB46)
| Code | Status | Message / what to do |
|---|---|---|
| `lab.file_outside_repo` | 400 | "That file is outside the repository." / `@` files must be inside the repository this thread works in. Remove the `@path` that leaves it (a `..`, an absolute path, `~`, a drive, or a link that ends outside), or pick a file from the list that `@` offers. Raised by `POST /messages/:id/lab` before any run exists. |
| `lab.command_refused` | 403 | "NVX Ancile did not run that command." / The gate refused the line typed after `!` on its real text (a floor, a policy, a scope). `error.hint` has the reason. Nothing was run. |
| `lab.command_unavailable` | 503 | "Commands can't run just now." / The terminal tools are not loaded. Restart NVX Ancile, then try again. |
| `lab.command_untrusted` | 403 | "This repository's commands are not trusted yet." / Look at the command files, then trust them (`POST /lab/commands/trust`). A file that changes is asked about again. Where the folder's own Claude Code settings are waiting on a yes (GH1c) the hint says so. |
| `lab.command_changed` | 409 | "This folder's command files changed since you looked." / Read the new list, then trust the commands again. The hash sent is not the one the files have now, so nothing was trusted. |
| `lab.command_folder_untrusted` | 409 | "This folder's Claude Code settings are not trusted yet." / It has hooks or servers of its own that wait for your yes. Trust the folder in a Claude Code thread first, then trust its commands. |
| `lab.command_nothing_to_trust` | 409 | "This repository has no command files." / Nothing was changed. Add Markdown files to `.ancile/commands/` to offer commands. |
| `lab.command_bad_name` | 400 | "That is not a command name." / Use lower case letters, digits, "-" and "_", starting with a letter, up to 40 characters. |
