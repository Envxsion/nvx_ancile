## Follow a checkout (BA1)
| Code | Status | Message / what to do |
|---|---|---|
| `desktop.follow_folder_refused` | 422 | One of six lines, in `error.context.reason`: "No folder was chosen" (`empty`), "That is not a full path" (`not_absolute`), "That folder does not exist" (`missing`), "That path is a file, not a folder" (`not_a_folder`), "That folder is not an nvx_ancile checkout" (`not_nvx_ancile`), "That folder is not a git checkout" (`not_git`) / Each has its own hint: enter the full path of the top folder of your nvx_ancile checkout, the one whose `package.json` is named `nvx-ancile` and which holds `services/core` and `.git`. Nothing was saved. Settings, This computer, Desktop, Follow a checkout (docs/desktop.md). |
| `desktop.follow_unavailable` | 422 | "Following a checkout is only in the desktop app" / A source checkout already runs its own code with `pnpm start`. Open the installed NVX Ancile app to follow one. |
| `desktop.follow_not_saved` | 500 | "The setting could not be saved" / Check that NVX Ancile's data folder can be written to, then try again. |
