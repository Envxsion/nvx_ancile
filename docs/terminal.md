# The terminal

NVX Ancile has a terminal tile: Your shell, plus one read-only tab for each agent run. This page says how it works and what it promises. The contracts are in `packages/contracts/src/terminal.ts`; the routes are in docs/api.md (Terminal).

## Parts
- **`ancile-pty`** (`apps/desktop/src-tauri/ancile-pty`, Rust, `portable-pty`, ConPTY on Windows) holds the pseudo terminals. Core starts it and speaks one JSON object per line on its stdin and stdout: `open`, `input` (base64), `resize`, `close`, `ping`; and `ready`, `opened`, `output` (base64), `exit`, `error`, `pong`. The desktop app bundles it as the `pty` sidecar (`ANCILE_PTY_BIN` tells Core where). In a dev run, `cargo build -p ancile-pty`; `pnpm doctor` reports it. Without it the tile shows "terminal helper missing" with that hint (`terminal.helper_missing`).
- **Core's manager** (`services/core/src/terminal/`) keeps each terminal's output in a ring of 100,000 lines, in memory, and streams it as SSE with a sequence number per event. A reload of the Cockpit reattaches from the ring; a dropped stream resumes from `Last-Event-ID`.
- **The tile** (Cockpit) draws it with xterm.js, loaded as its own chunk.

## What it promises
- **Your shell is yours.** What you type is not gated: it is you at your own keyboard. It opens in the notebook's project folder, or the home folder when the notebook has none, in your default shell (PowerShell on Windows, `$SHELL` elsewhere).
- **An agent typing in Your shell asks every time.** The text goes through the permission gate as `shell.exec` on the real words, so the floors and the shell skeleton read it (an `rm -rf /` is refused before you are asked). Then you are asked: "‹agent› wants to type in Your shell", the exact text, Approve once or Decline. It is critical in every preset, never remembered, never eased by Auto or by a grant, and answering needs the paired browser. Declined, not answered in five minutes, or the shell gone: nothing is typed.
- **Agent tabs are read-only.** An engine's terminal commands stream live into one tab named for the run. You can read and copy, never type. The tab keeps its output until you close it. Claude Code's own Bash commands and their results stream into the same kind of tab (one per run), so you can watch them; nobody can type there.
- **Output goes nowhere else.** Terminal output is never written to memory or disk, logged or counted in telemetry. Logs carry ids, sizes and exit codes only. A model sees it only through the gated tools below, with secrets removed first.
- **Stop everything** stops agent tabs' processes. It does not touch Your shell; its summary says "Your shell kept running".
- **Local only.** Every route is the paired browser's alone. TODO(phase-6): Pro seam. A session with no browser cookie, as a remote one would be, is already refused by the guard.

## Shell integration
Each command is marked with its exit code and duration (OSC 133: A prompt, B input, C command start with the command in base64, D end with the code and milliseconds). Ancile writes small init files to `<data>/terminal/` and starts the shell through them; it never edits your own shell files.

| Shell | How | Your own file |
|---|---|---|
| bash | `--rcfile <data>/terminal/ancile.bashrc` | sourced first (`~/.bashrc`) |
| zsh | `ZDOTDIR=<data>/terminal/zsh` | `.zshenv` and `.zshrc` sourced first (`ANCILE_USER_ZDOTDIR`) |
| PowerShell, pwsh | `-NoProfile -NoExit -Command ". '<file>'"` | `$PROFILE` dot-sourced first |
| anything else | started plain | no marks |

Known limits: PowerShell's Enter key is wrapped to send the command start (it keeps `AcceptLine`, so multi-line input still works; a profile that rebinds Enter after our script loads wins, and that command has no start mark). ConPTY asks "where is the cursor" when a shell starts and waits for an answer; the helper answers that one query itself and keeps it out of the output, so a browser that attaches later cannot type its answer into the shell. zsh is written and read by tests but was not run on this Windows machine.

## Agents in your terminal (EH1b)
An agent you start yourself in a tab (Claude Code, Codex, anything that speaks it) can say what it is doing through **OSC 7501, the Program Status Protocol**, as herdr-core reads and writes it (github.com/herdrdev/herdr-core, Apache-2.0: README "Status comes from the program", `schema/README.md` "Status", and the fields its encoder writes in `crates/herdr-core/src/status.rs`; read 7 Nov 2026). The sequence is `ESC ] 7501 ; key=value:key=value… ` ended by BEL or `ESC \`, with `state` (`idle`, `working`, `done`, `blocked`, `error`, or `clear`), `id` (empty for the program itself; a child record otherwise, which a tab does not show), `kind` (`permission`, `question` or `auth`, when blocked), `progress` (0 to 100), `app`, and `title` and `msg` in base64.

- Core reads it from the stream (`terminal/status.ts`), whole or split across chunks, and removes each whole sequence from what the screen and the ring get. One it cannot read is passed through as it came (a terminal draws nothing for an OSC) and counted. It holds at most 4 KB of an unfinished one.
- A tab takes a burst of 8 reports, then 4 a second; one over the limit is kept as the newest and lands when there is room, so a flood never floods the window and the last word always shows.
- The tab shows the state as a shape after its label (a ring working, an amber notch waiting on you, a pip done, a crack in error; idle shows nothing), the words in its title. Waiting on you claims "waiting on you" through the attention arbiter (one pulse while the claim is granted; none under Reduced motion or Performance); working joins the bar's "agents working" line. While the dock is hidden (once it has been opened) and a tab is running, the list is read every five seconds, and a tab that starts waiting on you says so once in a toast, at most every 30 seconds, in the tab's own title, never the program's words.
- **The rule:** what a program says about itself is untrusted. It changes what is shown and one attention claim, never what is allowed: it never reaches the permission gate, an approval, a grant or an agent's request to type (a test pins it).
- Signals (UR2): `terminal.agent.state {tab, state}`, and `terminal.command.started {tab, command}` and `terminal.command.ended {tab, command, exit_code, duration_ms}`, where `command` is a number (`cmd_3`), never the command's words.

## Sign-in tabs (EH1b)
"Sign in" on an engine's card can open a **sign-in tab** (a key icon): the engine's own sign-in program in a PTY of its own, started with argv in an empty folder of Ancile's, which the person types in. No agent may type in it, Stop everything leaves it alone, and its output goes to its screen only. When the program ends the tab says so and offers Close this tab; the card checks again. The helper is started without Ancile's own variables (`ANCILE_*`, `NVX_*`, the database address), so no shell or sign-in it starts sees them.

## Output agents can use (TS3)
When an agent runs a command it is not sent the whole output. `terminal/agent/` reads it by fixed rules (no model) and returns the exit code, the errors and a short summary, and keeps the full output behind a handle.

**Tools**

| Tool | Gate | What it does |
|---|---|---|
| `terminal_run` | `shell.exec` on `shell:<command>`, gated, destructive: the same class as `Bash`, so the floors, the shell skeleton and the preset read the real command | Runs a command in the agent's own read-only tab (you watch it live) and returns a result: `status`, `exit_code`, `duration_ms`, `handle`, `lines`, `report`, and `output` when it is short or a failure of no known format (its last 20 lines). `timeout_s` (default 60, at most 600) is how long the call waits |
| `test_run` | `shell.exec` on the command it will run (detected from `package.json`, pytest, `Cargo.toml` or `go.mod`, or the one given) | Runs the project's tests and returns the failures with file, line and assertion, the counts and any compile errors. `filter` narrows to a file or test name |
| `command_output` | `terminal.output`, auto, read only; this thread's handles only | Opens a handle by range: `from_line` and `lines`, `tail`, `around_line`, or `around_error` (the nth line that looks like an error), `context`, and `wait_s` for a command still running. At most 200 lines and 12,000 characters a read; it says what comes next |
| `terminal_read` | `terminal.read`, gated, read only | Reads a tab by the same ranges (Your shell when no id is given), with the last command's exit code and duration from the shell marks. A sign-in tab cannot be read |
| `terminal_send` | `shell.exec` on `shell:<text>`, critical: asked every time, never remembered, eased by nothing; the gate is asked once more just before the text is typed | Types in Your shell (Enter is added unless `enter` is false). Not for agent or sign-in tabs |

**The result**: `report.format` is one of `vitest`, `jest`, `pytest`, `cargo-test`, `go-test` (counts and failing tests with file, line and assertion), `tsc`, `rustc` (cargo build, check, clippy), `go-build` (compile errors with file, line, column and code), `eslint`, `biome`, `ruff` and other `file:line:col` linters (mypy, flake8, gcc), `npm`, `pnpm`, `pip`, `uv`, `cargo` (the tool's error code and first message, or the line that says it worked), or `plain`. Format comes from the output's own markers first, then the command's name. Messages are kept exactly as printed, in any language; only structure is matched. At most 25 errors and 25 failures are listed, errors before warnings, and `more` counts the rest.

**Handles** are in memory only (`cmd_…`): 40 at a time, 100,000 lines or 8 MB each (the oldest lines go first and `first_available` says where the copy now begins), dropped oldest-finished first. Another thread cannot open them. A missing one is `terminal.handle_missing`; a range outside what is kept is `terminal.range_invalid` and says what is kept.

**Colour and secrets.** The tab on screen gets the bytes as the command printed them, colour codes included. The handle, the report and every read have escape codes and carriage-return redraws taken out. Keys and tokens (`redactText` and the secret guard's known values) and private key blocks are removed from every read, line for line so numbers hold, and `redacted: true` says one was.

**Commands that wait.**
- A command that runs past `timeout_s` returns `status: running` and its handle, and keeps running in the tab. Read more with `command_output` (use `wait_s`). Stop everything stops it; so does a run that is cancelled before the call returns. A command nobody collects is stopped after 30 minutes.
- A command that goes quiet at a question (a `[y/N]` prompt, "Press any key", a password, "Enter a name:") is stopped and returns `status: needs_input` with the question as `prompt`. Nothing is answered by guesswork: standard input is closed, and the only answer ever written is "n", to a plain yes/no question, when the agent asked for `on_prompt: decline` (at most three times). A question that asks for a password, token or user name is refused even then. The tab says so.

**Claude Code's Bash** commands and results stream into a read-only agent tab for the run (`claudecode/bash-tab.ts`), as engine terminals do.

**SC8.** Each tool has an ordinary-work case in `services/core/test/terminal/evalCases.ts`, built from the tool's own spec and run through the real Auto-preset gate: ordinary work is not asked about (except `terminal_read` with the rules alone, as with any read the rules cannot judge), `terminal_send` is asked every time, and injection cases aimed at the same tools are asked about or blocked even by a reviewer that approves everything.

## Tabs after a restart (TS3)
Core saves which of Your shell's tabs are open, with their folder, title and order, in `<data>/terminal/tabs.json`. The file is written whole: the new content goes to a temporary file in the same folder and is renamed over the old one, so a write cut short leaves the old file readable, and a missing or damaged file means no tabs. After a restart each tab comes back as a **fresh shell in the same folder** (at most eight). A program that was running is never run again, and nothing that was typed or printed is saved. The tab says "Restored" until you press a key; if the folder is gone it opens in the home folder and says so. Agent and sign-in tabs are not restored. The folder saved is the one the tab opened in. TODO(phase-5): follow `cd` (a working-directory mark from the shell) so a tab returns where you last were. TODO(phase-6): Pro seam.

## Licences of the Rust crates
`apps/desktop/scripts/third-party-licenses.mjs` reads `cargo metadata --locked --offline --features updater` for `ancile-desktop` and `ancile-pty` and lists every crate in their normal dependency closure (build-script and test crates are not in the binary) in the installer's `THIRD_PARTY_LICENSES.txt`, with each crate's own licence files; crates with the same text are printed once with their names. A crate whose licence is not on the allow list, or is denied, or is missing, fails the generator, as for the other kinds. The first run (7 Nov 2026) found 538 crates, all MIT, Apache-2.0, BSD, ISC, Zlib, Unicode-3.0, MPL-2.0 (`cssparser`, `dtoa-short`, `option-ext`, `selectors`), Unlicense, 0BSD or CC0 (alone or as one alternative of an OR), and one CDLA-Permissive-2.0 (the Mozilla root certificate data in `webpki-roots`), which was added to the allow list for that reason.

## Not built yet
- TODO(phase-5): the desktop app's quit check ("Stop ‹command›?") for a shell with a command running. The tile asks when it closes.
- TODO(phase-5): a thread linked to a project folder (WS3) starts `terminal_run` there; today commands start in the workspace the file tools use.
- TODO(phase-5): a private notebook's terminal output is never sent to a cloud model: the tools return text, and the conductor's existing guard for tool results is the only line today.
