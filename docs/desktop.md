# The desktop app

NVX Ancile for Windows, macOS and Linux: one installer, one window. It runs every service for you (the database, Core, sources and search) on your own machine, so there is no Node, Python or Docker to install.

## Install

Download the installer for your system from the [releases](https://github.com/Envxsion/nvx_ancile/releases):

| System | File | Notes |
|---|---|---|
| Windows 10 and 11 | `NVX Ancile_<version>_x64-setup.exe` | Installs for your account only, no administrator rights needed. An `.msi` is there too for managed machines. |
| macOS 13 and later | `NVX Ancile_<version>_aarch64.dmg` | Drag it to Applications. |
| Linux | `.AppImage` or `.deb` | The AppImage runs anywhere: make it executable and open it. |

The window connects itself to Core, with no question. Core answers only its owner, and the install key is a file any program of yours can read, so the app does not use it. Each time the app runs it makes one random secret in memory (`host_secret.rs`) and writes it as a single line to Core's standard input when it starts Core, with `ANCILE_HOST_PIPE=1` to say a line is coming; it is in no file, no argument and no environment variable, and Core keeps only its hash. The app then asks Core for a one-time code with that secret and opens the Cockpit through Core's pairing address (`core_api.rs`, `pair_address`), which makes the window's session at once. The window is on the Cockpit's own host name, `<label>.ancile.localhost` (the label is in `cockpit-host` in the data folder, `layout.rs`), and never on `127.0.0.1`: a session cookie belongs to a host name, and every other app on this computer shares the loopback ones (docs/api.md, The Cockpit's address). The services and the shell still call Core on `127.0.0.1`. If that fails, the window opens the Cockpit anyway and it says "Connect this browser"; quitting and opening the app again tries once more. Any other browser, including one on the same computer, is paired by a confirm: it appears in this window as "A browser on this computer asks to be paired as you. Pair it?", and Settings, This computer, Paired browsers lists and removes them.

**Git.** Memory keeps its history with git, and the installer carries none. NVX Ancile uses the git you already have, wherever it is: the program `ANCILE_GIT` names, then `PATH`, then where git installers put it (Git for Windows, Scoop, Chocolatey, Homebrew, the Xcode tools). A desktop app often starts without the shell's `PATH`, so a git that works in a terminal still counts. On Windows, when there is none, NVX Ancile downloads a small copy (MinGit, about 53 MB, from the official Git for Windows release, checked against its published SHA-256) into `tools/git` in the data folder, once, and tells you in the notifications. No installer runs and no administrator rights are needed. It is run as a separate program: Git is GPL-2.0 and its licence (`LICENSE.txt`) and a note with the version and the source address (`NOTICE.txt`) sit beside it in that folder, and the doctor's `memory.git` check says where the git in use came from and where its licence is. Delete the folder at any time: it is fetched again only when it is needed and no other git is found. `ANCILE_GIT_FETCH=0` turns the download off (the error then says how to install git). On macOS and Linux nothing is downloaded: Core says how to install git. If security software blocks the downloaded copy, the error names its folder; allowing it is enough.

The first start takes about half a minute while the database is created. After that, NVX Ancile is ready in a few seconds. The window opens as soon as Core is ready; sources and search, the GPU nodes and the lab start beside it, and the status bar says "Warming up: sources and search" until they are up. If one fails, the app stays open with that service marked and the log to read. The first time you add a source, the search models (about 130 MB) are downloaded once.

## Where your things are

| What | Windows | macOS | Linux |
|---|---|---|---|
| Your data: database, memory, sources, settings | `%APPDATA%\NVX Ancile` | `~/Library/Application Support/NVX Ancile` | `~/.local/share/NVX Ancile` |
| Logs, one file per service | the `logs` folder inside it | same | same |
| Secrets (the key that protects your provider keys, the services' tokens, the database password) | Windows Credential Manager, under "NVX Ancile" | Keychain | the Secret Service (GNOME Keyring, KWallet) |

The secrets are made the first time NVX Ancile starts and never written to a file. If you delete them, your data is still there, but the database will not open with a new password and any provider keys you saved must be entered again. Keep them, or back up the data folder together with them.

The tray icon shows whether NVX Ancile is ready, opens the logs folder, and quits. It also says when something waits: a violet dot on the icon while an approval is waiting, and a soft pulse of the icon while a run is live (a few frames swapped by one short-lived thread that exists only while a run is working; nothing wakes at rest). The menu lists "N waiting for you" (only while something waits; it opens that approval), New thread, and the last five threads; a thread in a private notebook is listed as "Private thread". The counts come from the poll the app already makes and the list from `GET /internal/v1/desktop/tray`. TODO(phase-5): Quick ask once a quick-ask window exists, and "Pause automations for 1 hour" once automations have a global pause.

## Closing, quitting and where the window opens

**Closing the window.** The first time, NVX Ancile asks once: *Keep running in the tray* or *Quit*. It remembers, and Settings, Desktop changes it. Keeping it in the tray means runs, Claude Code threads and checks carry on while the window is closed. On macOS the close button hides the window and Cmd+Q quits; with no tray (some Linux desktops) the close button quits.

**Quitting** (the tray, Ctrl+Q, Cmd+Q, or the close button once Quit is chosen) first looks for runs working and approvals waiting. If there are any it asks: "2 runs in progress. Stop and quit, or wait until they are done?" with *Stop and quit* and *Wait*. A computer shutting down or logging out is never held up: there is no question and the window is not hidden. If Core is still starting there is nothing to lose, so it quits at once. Quitting to install an update does its own check first.

**Where the window opens.** Its size, place, monitor and whether it was maximised or full screen are kept in `window-state.json` in the data folder (so they belong to this computer), and restored before the window is shown. A monitor that is gone puts it in the middle of the main one, a smaller resolution pulls it back on screen, another scale keeps the same apparent size, a size below the minimum is raised to it, and a damaged file means the default size in the middle. The rules are in `src-tauri/src/window_state.rs`.

**More windows.** *Open in new window* (a thread's menu, the palette's action panel and its "Open this thread in a new window" command, Shift+click or Shift+Enter on a thread or notebook in the sidebar) opens the same Cockpit at that address in a window of its own. The Cockpit asks with `window.open` on one of its own pages; the shell hears it (`on_new_window` in `src-tauri/src/main.rs`, the page list in `links.rs`), asks Core for a pairing code as the first window did, and opens a real window. The Cockpit gets no native command for this and its capabilities are unchanged. Windows after the first remember their place **per monitor** in `window-places.json` (the last bounds a window had on that monitor): a new window opens on the monitor of the window that asked, at that monitor's place, stepped down and right if a window is already there, or centred when the monitor has none yet. A place remembered for a monitor that is gone is not used: the window opens on the main one. A new window is never born full screen. The first window keeps its own place and its own title (it counts what waits for you); the others take their title from the page. Every window counts as "the window" for notifications: with the first one in the tray and a thread open in another, a notification is not shown over your head. Two windows on one thread both stay live, each with its own stream and its own draft; each says "Also open in another window" (a BroadcastChannel carrying only window and thread ids, in the browser and in the webviews alike).

**Pro.** Your own scheduled automations keep running with the window hidden, and the tray says "Running in the background". In the free edition they wait while the window is hidden and run when it is back (backups and clean-up never wait). GPU idle-stop timers are never held back, in either edition: holding one would spend money.

## Notifications

With NVX Ancile not in front, a waiting approval or an answer that took 30 seconds or more sends a system notification, flashes the taskbar button (a badge on the macOS dock) and puts the count in the window title: "(2) NVX Ancile". Clicking the notification opens that approval or thread. It is set per kind under Settings, Notifications: **Desktop** also notifies you outside the window (approvals and runs start on Desktop); Pop up, Centre only and Off work as before. A thread in a private notebook gives a notification with no words from it, and any notice the bus stamped private says only "A private notebook needs you", with no body: the system may copy what it shows to your other devices. The shell asks Core for them (the Cockpit has no native access) with one long request that Core holds, up to 55 seconds, until something is queued or a count moves; the shell asks again at once, so a notification is no later than it was and nothing wakes at rest. It shows each once, and turns a burst into one notification. Focus Assist (Windows) and Focus (macOS) hold them back as the system decides. In a browser tab the same setting uses web notifications, after the browser asks permission; they say only that something is waiting.

On Windows a notification click is heard. On Linux it is heard when the notification daemon supports actions (GNOME, KDE and most others do; some minimal daemons ignore them). On macOS it is not, so there, and on a Linux daemon that ignores actions, coming back to the window within half a minute opens the same place.

**Pro.** An ordinary request's notification carries *Approve* and *Deny* on Windows and on Linux where the daemon offers actions. macOS shows no buttons: its notification backend in the plugin cannot draw them or hear them, so you open the request in the window. (TODO(phase-0.2.0): real macOS buttons through system action categories, which need a signed build to test.) Linux uses the `notify-rust` crate (MIT or Apache-2.0), already part of the notification plugin. If the request was answered in the window first, the button does nothing and a short note says so. They answer once, on the exact request, and leave no remembered permission. A critical request has no buttons and is refused if asked, and the free edition shows none.

## Updates and your data

**The database password is never on a command line.** The bundled Postgres launcher (pg0) takes a password only as an argument, which another program running as you could read from the process list. NVX Ancile starts it with a fixed throwaway password that is not a secret, then sets the real one (the one kept in the Credential Manager, Keychain or Secret Service) over the connection, before any service starts. The window in which the database holds the throwaway is about a second, on the first start of a data folder; Postgres listens on 127.0.0.1 only. An install made before this change is moved over on its next start.

**A backup before every update.** Before anything changes the shape of the database, NVX Ancile backs it up: on start, Core's preflight (`node dist/main.js --preflight`) looks for migrations this build would apply, to Core's schema, Knowledge's or the Controller's, and takes a backup with `pg_dump` from the Postgres pg0 installed, before Knowledge migrates and before Core starts. A brand-new, empty database needs none. The newest five are kept in the `backups` folder inside your data folder (`ancile-<date>-<time>-before-migration.dump`, with a `.json` beside it saying which NVX Ancile took it and at which schema), with up to two safety copies taken before a restore or before an older version is installed. Each migration then runs in one transaction: one that fails half way is undone, and the start-up screen says so.

**When something stops the update,** NVX Ancile starts only Core, which shows a start-up screen in the window instead of the app, and nothing touches the database:

| What happened | What you can do |
|---|---|
| The backup failed | Try again, or update without a backup if you keep your own copy (once). |
| The disk is too full (`Not enough free disk space: needs ~X, Y free on drive Z`) | Free space, then Try again. |
| An update failed and was undone | Try again, or restore the last backup. |
| Your data was updated by a newer NVX Ancile | Restore the backup taken before that update, or install the newer version again. |

The last one happens when an older version starts on data a newer one updated: an update was rolled back, or an older installer was run. NVX Ancile never runs a migration backwards. It knows which schema it expects (the newest migration it carries, Knowledge's newest revision, and the Controller's migrations) and refuses one it has never heard of. Restoring replaces your data with the backup, after taking a safety backup of what is there now; then every service starts again. Disk space is checked the same way before a source is added.

**Installing an older version.** When nvx.sh offers a build older than the one installed (a release was pulled), Settings, Desktop warns first, and installing backs up your data, then installs; if the backup fails, nothing is installed. That older version then offers the backup from before your last update.

**The update card.** Settings, Desktop shows the update on offer with its notes, size and progress, and a quiet pill in the status bar. Nothing downloads until you choose, so a metered connection is always asked first:

- **Restart now** downloads, then waits for runs and approvals to end (or asks whether to stop them), installs and restarts.
- **When I quit** downloads now and installs as the app exits.
- **Tonight** downloads now and installs at the next 03:00 on this computer, once nothing is running.

A download that breaks is tried again a few times from the start (the updater cannot resume), then reported with *Try again*. A signature that does not verify is refused by the updater and reported the same way. After an update, a "What changed" sheet opens once with the notes. The tray's update line does the same as *Restart now*.

**Pro.** The *Beta* channel, and *Go back to the previous version*: it asks nvx.sh for the version the update replaced, backs the data up first (the same path as an older build) and installs it. Pro arriving after a key is turned on says "Pro is ready: restart" on the Licence screen.

**Restoring by hand:** see [the restore runbook](runbooks/restore-backup.md).

**When Pro ends,** what Pro made (context packs, insights, fleet settings, sync state) stays in its own tables, readable and never deleted: Settings → This computer offers **Export Pro data** (`GET /api/v1/system/pro-data/export`, one JSON file) in the free edition and with a lapsed licence, and turning Pro on again brings it all back.

**A wrong clock.** Licence checks allow ten minutes of clock skew either way. When this computer's clock is further out than that, from a clock set ahead (which would otherwise end a licence early) or one clearly behind, the time nvx.sh gave at the last check, moved on by the time since, is used instead.

**Sleep.** When the computer wakes, Core notices the gap in its heartbeat: runs it was working on keep their place (their leases are renewed before anything else looks at them), runs left by a worker that is gone resume, the Claude bridge is checked and reconnected if it stopped answering, and the services are checked at once.

## Links

A thread's **Copy link** gives `ancile://thread/<id>`, which opens in the app whatever port it has. A link opens in the window that exists (it is brought forward from the tray, minimised or behind others), never in a new one. These links work (from `src-tauri/src/deeplink.rs`):

| Link | Opens |
|---|---|
| `ancile://thread/<id>`, `ancile://notebook/<id>` (or the short forms `ancile://t/<id>`, `ancile://n/<id>`) | that thread or notebook |
| `ancile://t/<id>?panel=sources&m=<message>` | that thread with a side panel tab (`sources`, `notes`, `tree`, `evidence`, `repo`) and a message marked; a tab or id it does not know is dropped |
| `ancile://new?text=…&notebook=<id>` | a new thread with the text in the box, **not sent** |
| `ancile://approval/<id>` | that request's dialog, **not answered** |
| `ancile://settings[/<group>]`, `ancile://help[/<topic>]` | Settings, or the help centre |
| `ancile://activate?key=NVX-XXXX-XXXX-XXXX` | Settings → This computer → Edition and licence, with the key filled in; you press the button |
| `ancile://flow/<id>` | the flow in the editor |
| `ancile://flow/<id>/run` (Pro) | a "Run this flow?" confirm |

A link to a private notebook is held like any other until Core is ready and the window is connected, and the Cockpit keeps the notebook's name, and the name of a thread in it, out of every window title and tab title (a title reads "Private notebook · NVX Ancile"). Until the app is unlocked, and until the Cockpit knows a notebook is not private, the title is "NVX Ancile" alone. A link to something deleted shows its Recently deleted entry with *Restore thread* or *Restore notebook*; a link to something you cannot see says so without naming it (`cockpit.link_unavailable`, docs/errors.md).

A link only opens a place. It never sends a message, answers an approval, runs a flow or spends: each of those stays a click in the Cockpit. An id that is not a plain identifier, or text over 4,000 characters, is refused before it reaches a path, and an id that is not here (deleted, another workspace, another team member's) gets a plain "not here" with a way on. A link given to a second launch of the app is read too, and a link that arrives before Core is ready waits for it.

**Pro.** `ancile://flow/<id>/run` is for scripts, Raycast or a Stream Deck. The first one asks "Allow links from this app?"; after that each link shows the flow and a *Run flow* button with a box for the message. Nothing runs until the button is pressed.

## Links

A web link (`http`, `https`) or an email link (`mailto`) in the Cockpit opens in your system browser or mail client, never inside the app window. Links to NVX Ancile pages open in the app. Any other scheme (`file`, `javascript`, a custom protocol) does nothing. The shell enforces this in Rust (`src-tauri/src/links.rs`, through the webview's navigation and new-window handlers, opening links with `tauri-plugin-opener` from Rust); the Cockpit still has no native APIs, and the content security policy is unchanged.

## Keyboard

Inside the desktop app there is no browser around NVX Ancile, so every shortcut reaches it, including ones a browser keeps for itself (Ctrl+N, Ctrl+T, Ctrl+W).

## Uninstall

- **Windows:** Settings → Apps → NVX Ancile → Uninstall.
- **macOS:** move NVX Ancile from Applications to the Bin.
- **Linux:** delete the AppImage, or `sudo apt remove nvx-ancile`.

Uninstalling keeps your data. To remove it too, delete the data folder above and the "NVX Ancile" entries in your keychain.

## Building it yourself

You need what a development checkout needs (Node 22.12+, pnpm, uv) plus Rust 1.88 or later. On Linux, also `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev libsecret-1-dev`.

```bash
pnpm install
pnpm --filter @nvx/ancile-desktop sidecars   # build every service into apps/desktop/src-tauri/sidecars
pnpm --filter @nvx/ancile-desktop tauri build
```

The installers land in `apps/desktop/src-tauri/target/release/bundle/`.

What `sidecars` builds, and roughly how big each part is on Windows:

| Part | What it is | Size |
|---|---|---|
| `pg0` | Embedded Postgres 18 with pgvector, one binary | 57 MB |
| `node` | The Node runtime Core runs on | 80 MB |
| `core` | Core, bundled with esbuild, with its production dependencies (flat, without type definitions or source maps) | 51 MB |
| `cockpit` | The Cockpit's production build, served by Core (no source maps in a Pro build) | 4 MB |
| `controller` | The Controller (GPU nodes) as one esbuild bundle with its migrations; it migrates its own schema at start | 1 MB |
| `lab` | The agent engine (opencode, unchanged) compiled to one binary by `scripts/build-lab.ts` with a pinned Bun from npm | 138 MB |
| `knowledge` | A standalone CPython 3.12 with the locked dependencies and the Knowledge service | 371 MB |
| `share` | Configuration, prompts, the memory template and the database setup | under 1 MB |

Add `--with-models` to include the search models, so the first source needs no download. Rebuild one part with, for example, `pnpm --filter @nvx/ancile-desktop sidecars core`.

Core is not a Node single-executable application: that format takes one CommonJS file and cannot load Core's WebAssembly policy engine from disk, so the app ships the Node runtime next to an esbuild bundle instead. The lab and the Controller are optional: if either is missing or fails to start, the rest of the app still starts.

The lab runs commands a model chose, so the desktop gives it an environment built from nothing, as `agentEnv()` does in development: system basics, its own server password, a gateway token that can only ask Core for model calls, and its injected config. It never sees the service token, the database or any provider key (`lab_env_for` and `isolated_env` in `supervisor.rs`, with tests). The commands the lab starts get less again: the lab's own server password and gateway token are removed from their environment (patch 6 in `vendor/opencode/PATCHES.md`).

The Controller starts with RunPod and no key. Once a RunPod key is saved in Settings → Models → Accounts and keys, Core gives it to the Controller each time it starts, so Settings → Models manages your pods from the first minute of every launch.

### Trying a build without touching your workspace

`cargo run` in `apps/desktop/src-tauri` starts a debug build. Three variables keep it apart from your everyday data:

```bash
ANCILE_DESKTOP_DATA_DIR=/tmp/ancile-try \
ANCILE_DESKTOP_PORT_BASE=18700 \
ANCILE_DESKTOP_PROFILE=try \
cargo run
```

The profile name keeps its keychain entries separate too. By default the app uses ports from 17700, away from a development stack (7700) and the test stack (7800).

### The version

Each part reads its version from its own build, never from a number written in the code: Core and the Controller from their `package.json` (the bundler fixes it as `__ANCILE_VERSION__`; from source it is read from the file), the Cockpit the same way through Vite (it goes into an error's debug info), Knowledge from its installed package (`pyproject.toml`), and the desktop app from `Cargo.toml`, which it hands Core as `ANCILE_APP_VERSION`. Every place a release declares its version (the root and every workspace `package.json`, `pyproject.toml`, `Cargo.toml` and `tauri.conf.json`) must agree; Core's test `test/system/version.test.ts` fails when one does not, or when a version is written into the code by hand. A release bumps them together.

## Follow a checkout

New work lands on the integration branch several times a day, and the installed app only changes with a new installer. **Follow a checkout** (Settings, This computer, Desktop; an advanced row, off by default, desktop app only) makes the installed app run a local nvx_ancile checkout instead: Core, Knowledge, the Controller and the lab run from that checkout's build output, and the Cockpit it serves is the checkout's. A plain restart after a merge is enough to pick the merge up.

**Turn it on.** Enter the full path of your checkout and turn the switch on (typing the folder and turning the switch on is one step), then press **Restart to follow the checkout**. The folder is checked when it is saved, and again by the app when it starts, and is accepted only if it is a git checkout of nvx_ancile:

- the root `package.json` is named `nvx-ancile` (that is the marker: a file in the repo root that only this project has, and `services/core/package.json` must be named `@nvx/ancile-core` beside it);
- `.git` is there (a folder, or the file a git worktree has);
- the path is a full path with no `..` in it.

Anything else is refused with a plain line and what to do (`desktop.follow_folder_refused`, docs/errors.md). The setting is a file, `follow.json` in the data folder, which Core writes and the app reads before Core exists. Only the paired browser can change it, never a script holding the install key, because it decides which code and which build scripts run at the next start.

**The data rule.** Only code comes from the checkout. The app's own data folder, its embedded Postgres, its ports (from 17700) and the secrets in the keychain stay exactly as they are. The checkout's own `.env`, `data/` and `.ancile/` (the dev stack's database on port 5433 and its data) are not read and not touched: every service is handed the app's own database address, data folder and secrets. As a last guard, if the app's Postgres port is 5433, or its data folder is inside the checkout's `data/` or `.ancile/`, nothing from the checkout starts and the installed code runs.

**What runs from where.**

| | Followed | Always the installed one |
|---|---|---|
| Core | `services/core/dist` (`pnpm --filter @nvx/ancile-core run build`) | The Node it runs on |
| The Cockpit | `apps/cockpit/dist` (`vite build`) | |
| Knowledge | `services/knowledge/.venv` (`uv sync --frozen --inexact --extra embed --extra extract`) | |
| The Controller | `services/controller/dist` | |
| The Claude bridge | `services/claude-bridge/dist`, found beside Core | |
| The lab | `vendor/opencode`, run with Bun as `pnpm start` runs it, when Bun and the lab's packages are there | The installed lab binary otherwise |
| Config, prompts, memory template, the database set-up file | The checkout's `config/`, `prompts/`, `memory-template/`, `infra/db/init.sql` | |
| The database | | pg0, the app's own |
| The terminal helper, and the desktop app itself (this window, the tray, the updater) | | Yes: they change only with a new installer |

A followed Core is the free edition: the Pro part is bundled by the installer's build only. Pro's tables stay on disk and come back the next time the installed version runs.

**Freshness.** Before anything starts, whatever is older than its sources is built again, the idea of `scripts/boot.mjs --built` (BA1) with the same folders, so a start with nothing new takes a moment:

| Step | Rebuilt when a source is newer than |
|---|---|
| Dependencies (`pnpm install --frozen-lockfile`) | the stamp `node_modules/.ancile-follow-installed`, against `pnpm-lock.yaml` |
| The Cockpit | `apps/cockpit/dist/index.html`, against the Cockpit's source, `packages/contracts/src` and `packages/aperture/src` |
| Core | `services/core/dist/main.js`, against Core's source, the contracts, `packages/resilience` and `packages/plugin-sdk` |
| The Controller | `services/controller/dist/main.js`, against its source, its migrations and the contracts |
| The Claude bridge | `services/claude-bridge/dist/main.js`, against its source |
| Knowledge's environment | the stamp `services/knowledge/.venv/.ancile-follow-synced`, against `uv.lock` and `pyproject.toml` |

Only a file that is newer counts: a merge that does nothing but delete files does not by itself make a step stale. Delete the step's output (or touch a source) to force one. Each step is a row on the start-up screen ("Building the Cockpit") while it runs, and its output goes to `logs/build-<step>.log`. A build step gets a plain environment (system basics and where `pnpm` and `uv` live), never the services' secrets; it runs in the app's job object, so quitting stops it. `pnpm` and `uv` must be on your PATH.

**When a build fails.** The app does not start half a checkout. It runs the installed code, and says what failed: the start-up screen says the checkout could not be used, and Settings shows the step, the last lines of its output (also in `logs/build-<step>.log`) and the command to run yourself. A folder that is not a checkout, or git that cannot be run, is handled the same way. `follow-status.json` (next to `follow.json`) keeps what the last start did for Core to show.

**The schema rule.** Core's preflight already backs the database up before it migrates, so the checkout may migrate it forwards. The risk is turning Follow off (or a build failing) after that, and starting the installed code on a database it does not know. When the last start ran or tried a checkout and this one runs the installed code, the app lists the migrations in `core._migrations` and compares them with the ones the installed Core carries. If the database holds a migration the installed build has never heard of, nothing starts. One plain line says why ("The checkout you were following changed your data (up to 0120_x), and this installed version only knows up to 0110_y."), your data is not touched, and a question offers **Keep following** (turns the setting back on and restarts) or **Update the app** (opens the releases page). Core's own preflight (`system.database_newer`) stays behind it as the second guard. A normal install never runs this check.

**Picking up merges.** The app looks at the checkout's HEAD when it starts, and at **Restart on the latest checkout**, which is a line in the tray menu and a button in Settings while following. Either stops every service cleanly (asking first if a run or an approval would be cut off), starts the app again and rebuilds what changed. There is no file watcher: a plain restart after a merge is enough. TODO(phase-5): offer the restart by itself when HEAD moves.

**What shows that it is not a release.** The status bar's first reading says `following <branch> at <hash>` (for example `following integrate-1125b at 703f9209`, from `git`, eight characters of the commit) and opens the setting; it is there only while the checkout runs. While the setting is on but the checkout could not be used (so the installed version is running, which is easy to miss), the same place says "Checkout not followed" in a warning tone, and the setting says why.

**Updates are paused.** Nothing from nvx.sh is checked or offered while following, so a release is never installed over a checkout; the tray's update line says so, and so does the setting. Turn Follow off to get updates again.

**Switch back.** Turn the switch off and press **Restart on the installed version**: the app runs the bundled code again from the next start. If the checkout migrated your data in the meantime, the schema rule above applies. If the app will not start at all, delete `follow.json` in the data folder (or set `"enabled": false` in it) and start the app again; nothing else needs to change.

**Try it without touching your workspace.** Run a debug build with the three variables from "Trying a build without touching your workspace" above, and point the setting at a checkout. The unit tests for the folder check, the freshness decision, the schema comparison and the version line are in `src-tauri/src/follow.rs`; `services/core/test/system/follow.test.ts` checks that Core and the app agree on the marker, the file names and every refusal's words.

## Content Security Policy

The app has two kinds of page, and each has its own policy.

**The start-up screen** (`apps/desktop/splash`) is served by Tauri. Its policy is in `tauri.conf.json` (`app.security.csp`): `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src ipc: http://ipc.localhost; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`. Tauri adds the hashes of the page's inline script and style when it builds, and the `ipc:` sources (`http://ipc.localhost` on Windows) are how the screen hears the supervisor's status events. It is the only page with a capability.

**The Cockpit** is served by Core on its own host name, `http://<label>.ancile.localhost:<port>` (17700, or a free port when that is taken); the window moves there when the services are up. Core is the Cockpit's own origin, so `'self'` covers every request it makes: REST, the event streams (SSE) and, in development, the dev server's socket. The Cockpit has no Tauri capability and makes no IPC call, so its policy has no `ipc:`. The policy lives in `packages/contracts/src/csp.ts` and reaches the page twice; policies only ever add up, so each part can only narrow the other:

- A `<meta>` in every page the build writes (`vite.config.ts` fills it, with the hash of each inline script):

  ```
  default-src 'self'; script-src 'self' 'sha256-…'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self';
  worker-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'
  ```

- A header from Core (and from the dev server), for what a `<meta>` cannot say: `frame-ancestors 'none'; frame-src http://<host>/frame.html`, the frame host's exact URL at the address the browser used. The frame host itself is sent with `sandbox allow-scripts`.

The exceptions, and why each is there:

| Directive | Exception | Why |
|---|---|---|
| `script-src` | `'sha256-…'` | The theme script in `<head>` (`BOOT_SCRIPT`), so the first paint has the right theme; the dev server's React refresh preamble in development. Hashes are computed at build time, so a changed script that is not rebuilt does not run. No `'unsafe-inline'`, no `'unsafe-eval'` (zod runs jitless for this, `src/lib/strict.ts`). |
| `style-src` | `'unsafe-inline'` | `<style>` elements made at run time: a person's own CSS (Settings → Advanced), Radix's scroll lock, the dev server's CSS. Styles cannot fetch past `img-src` and `font-src`. |
| `img-src` | `data: blob:` | Pictures Python and artifacts draw (`data:`) and files offered for download (`blob:`). A remote picture the person chose to load comes through Core's image proxy, so no remote host is allowed (docs/images.md). |
| `font-src` | `data:` | Fonts pdf.js embeds from a PDF. |
| `frame-src` | `'self'`, narrowed by the header to `/frame.html` | Artifacts and the Python sandbox (below). |

**The frame host.** Artifacts and the Python sandbox used to be `srcdoc` frames. A `srcdoc` frame (or a `data:` or `blob:` one) inherits its parent's policy, so with the strict `script-src` above, no artifact could run a script. They now load `/frame.html`, an empty page with its own policy (`FRAME_HOST_CSP`, the widest any of them needs), and the Cockpit posts the document to it once; the host writes it into itself. The content still never comes from Core, the frame is still `sandbox="allow-scripts"` with an opaque origin, each document still carries its own narrower policy first, and no frame can be navigated anywhere but the frame host. docs/artifacts.md has the details.

Checked by `tests/e2e/csp.spec.ts` (every route, no violation, an injected inline script does not run), the artifact and Python sandbox suites (which now run under the policy), `apps/cockpit/test/csp.test.ts` and `services/core/test/http/csp.test.ts`.

## Signing and updates

Release builds are made by `.github/workflows/release.yml` on Windows, macOS and Linux. Signing and auto-update turn on only when their secrets are set in the repository's settings; none is in the code.

| Secret | For |
|---|---|
| `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD` | Signing the Windows installers (a base64 `.pfx`) |
| `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | Signing and notarising the macOS app |
| `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Signing the update bundles (the `.sig` beside each). A release build is refused without them. |

### Signed updates

The updater verifies every download with a public key that lives in one committed place, `apps/desktop/src-tauri/tauri.conf.json` under `plugins.updater.pubkey`. A release build (the only kind with the `updater` feature) fails in `build.rs` while that value is empty, and `publish-release.mjs` refuses to publish a build the installed app could not verify; `tauri dev` has no updater and is not affected. Set it up once:

1. On a machine you trust, make the pair: `pnpm --filter @nvx/ancile-desktop tauri signer generate -w <a path off this repository, for example a password manager's attachment folder>`. It asks for a password; keep it.
2. Keep the private key offline: in the password manager, never in the repository, never on a machine that runs pull requests.
3. Put the private key and its password in the repository secrets `TAURI_SIGNING_PRIVATE_KEY` (the file's whole content) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
4. Paste the public key (the `.pub` file's one line) into `tauri.conf.json` as `plugins.updater.pubkey`, and commit it. The key is public: committing it is the point.
5. `pnpm --filter @nvx/ancile-desktop test` then runs without the "not in yet" warning, and the next tagged release signs its bundles.

A build signed with one key is verified only by apps that carry its public key, so changing the pair later means every installed app must first update to a build that carries the new public key.

**The signature check before anything is published (GH1e).** Repository secrets cannot be read back, so nobody can look at `TAURI_SIGNING_PRIVATE_KEY` and see that it is the private half of the committed public key. The signatures prove it instead. Right after each installer build, and before any file goes to the public release, the workflow runs `node scripts/publish-release.mjs --verify`, which checks every `.sig` under `src-tauri/target/release/bundle` against `plugins.updater.pubkey` exactly as the installed app will: minisign, Ed25519, the prehashed form Tauri writes (a BLAKE2b-512 hash of the file) or the legacy form, and the signature's own trusted comment. The publish step repeats the check on the bundle it is about to send. A mismatch fails the job with the reason and publishes nothing: "was signed with a different key (id …) from the one committed in tauri.conf.json (id …)" means the secret is not the committed key's private half (fix the secret, or commit the matching public key); "does not match the file" means the file changed after it was signed. Locally, `node scripts/publish-release.mjs --verify` (optionally `--bundle-dir <folder> --conf <tauri.conf.json>`) does the same with no token and no network. `pnpm --filter @nvx/ancile-desktop test` proves it with key pairs it makes for itself, and with public test vectors from real minisign.

### How updates reach people

The desktop app checks nvx.sh for updates once its services are up, then every 6 hours, and whenever "Check for updates" is chosen in the tray menu. Pro installs receive Pro updates (see the licence screen in Settings → This computer). Nothing installs on its own: every install is a choice in Settings, Desktop or a click in the tray menu, and a plain update reads "Install NVX Ancile x.y.z and restart". An older build offered after a release was pulled is warned about and backed up first (see Updates and your data).

Where the licence token is kept: in the desktop app, in the OS keychain beside the other secrets; on a server install, in Core's encrypted secret store. It is never in Core's settings table, a log line, an `/api` answer, a trace or an error.

Pro arrives and leaves only by update; there is no separate Pro download to install over the free edition. When Pro ends, what it made stays on disk (see Updates and your data).

Publishing: a version tag builds the installers. The free edition becomes a public asset of the GitHub release, and nvx.sh offers it to the updater. One updater bundle per platform is published: the Windows NSIS setup, the macOS `.app.tar.gz`, the Linux AppImage. A version is never replaced: publishing a different build under a published version fails the job.

Which edition a build is: `NVX_TIER=free` at build time makes a free build even when `pro/` is on disk.
