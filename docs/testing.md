# Testing

| Command | What it runs | Cost |
|---|---|---|
| `pnpm test` | Unit tests (TypeScript and Python) | Free |
| `pnpm test:boot` | Each service's boot suite | Free |
| `pnpm start:e2e` then `pnpm test:e2e` | Browser journeys against the test profile, offline models only | Free |
| `pnpm test:runpod` | The RunPod adapter against the real API ([compute.md](compute.md)) | Free, or a few US cents with `--create` |
| `pnpm test:live --dry` | The live spec against the test profile, with offline models | Free |
| `pnpm test:live --yes` | The live suite below, with real models | Under $2, hard-capped |
| `pnpm test:gallery` | The states gallery and the layout check, Chromium and WebKit, on fixtures: **the merge gate for UI work** | Free, no Core |
| `pnpm gallery` | Browse the states gallery (`http://127.0.0.1:7912/testbed/gallery.html`) | Free |
| `pnpm perf` | What NVX Ancile costs at rest, at start-up and per route, against the efficiency budgets ([below](#efficiency-budgets-ef1)); takes about ten minutes | Free, offline models only |

## Where CI runs it

| Job | Platform | What it runs |
|---|---|---|
| Unit and integration | Linux, with Postgres | Every unit suite, the database tests, the boot suites, coverage |
| Unit on windows-latest | Windows | The unit suites without a database (the database tests skip themselves) |
| Unit on macos-latest | macOS | The same, on a push to `main` only (macOS minutes are slow and dear) |
| Accessibility, End to end | Linux | The Cockpit in Chromium, then the crawl in Chromium and in WebKit |

CI runs once per commit: a push triggers it on `main` only, a pull request triggers it for its own branch, and `workflow_dispatch` runs it by hand.

A failing test shows as an annotation with its file and line on the run page, which anyone can read without a GitHub login (the full log needs one). Vitest turns its `github-actions` reporter on by itself when `GITHUB_ACTIONS` is `true` and the config names no reporters. The TypeScript suites run through `node scripts/ci-test.mjs [test|test:boot] [args]`, not `pnpm -r run test`: pnpm puts the package's name in front of every line it prints, and GitHub reads a workflow command (`::error ...`) only at the start of a line, so the annotations never showed. A package that exits non-zero always gets one more annotation from the runner, titled `test failed in <package>`, with the last 40 lines it printed (`scripts/ci-annotate.mjs`): a crash, an unhandled error, a runner that is not vitest, or a process stopped from outside writes no annotation of its own, and without this a job ended with only "Process completed with exit code 1". pytest prints the same annotations from `services/knowledge/tests/conftest.py`.

The states gallery takes about 7,300 checks per engine, which is more than 45 minutes on one hosted runner, so CI runs it in four parts per engine (`pnpm test:gallery --shard=2/4`). Each part fails on a fault that is not in the baseline. A part cannot tell that a baseline entry no longer shows, so the `gallery-parts` job reads every part's `gallery-report/shard.json` (`node tests/gallery/merge-shards.mjs <folder> --expect 8`) and fails on an entry none of them shows. It also reads each part's `results.json` and says every fault outside the baseline in one place: GitHub keeps ten annotations a step and drops the rest, so the job writes at most ten (one per story and check, with its count and one example; the last one says how many groups did not fit) and the full list in the job summary. The grouping is in `tests/gallery/lib/groups.mjs`.

`pnpm test:e2e` without `E2E_BACKEND` starts its own Cockpit on `:7901` with no Core behind it. `E2E_FIXTURES_PORT` moves it (for a second run beside the first); the config refuses 7700, 7701, 7800, 7801, 7911, 7912, 5433 and 5434, and it never attaches to a server that is already listening (`E2E_REUSE_SERVER=1` opts in for one you started on the fixtures port). The pages under `/testbed/` load `src/styles/all`, as the app and the gallery do; a short list of their own once left the lightbox's buttons without their sizes.

Postgres stays on Linux because GitHub's service containers and the pgvector image are Linux only. The apps draw with different engines (Chromium on Windows, Safari's WebKit on macOS, WebKitGTK on Linux), so the crawl runs in WebKit too: `E2E_BACKEND=1 E2E_CRAWL=1 pnpm test:e2e crawl --project=webkit-dark --project=webkit-light` against `pnpm start:e2e`. Install it once with `pnpm exec playwright install webkit`. A test that only makes sense on one platform skips itself with a comment saying why.

One folder has several spellings: a hosted Windows runner reaches its temp folder as `C:\Users\RUNNER~1\...` (an 8.3 short name) while ast-grep, the language servers and the disk report `C:\Users\runneradmin\...`, and on macOS `/var` is a link to `/private/var`. Core compares two folders only after `files/canonical.ts` has turned both into the real one, and a test that wants a project folder "spelt another way" uses `services/core/test/support/spellings.ts` (`linkTo` makes a junction or symlink, which works everywhere; `shortNameOf` asks Windows for the short name and gives `null` where the volume makes none, so that test skips itself). Node's `fs.realpathSync` and the callback `fs.realpath` do not expand a short name, only `fs.promises.realpath` and `fs.realpathSync.native` do, so a test that needs "the real path of a temp folder" uses one of those. To try it on a Windows machine that makes 8.3 names, point `TEMP` and `TMP` at the short name of a folder with a long name (`cmd /c for %I in ("C:\long folder name") do @echo %~sI`) before running the touched tests.

Every test that calls Core's HTTP API carries credentials, because Core answers only its owner ([api.md](api.md#calling-the-api)). Core's own tests build the app with a known install key, which is a required argument of `createApp`. Their `call` helper acts as a paired browser (cookie and `Origin`), and `callAs` sends anything else: a script with the key, a stranger, a foreign origin. What is refused is proved in `services/core/test/http/local-auth.test.ts`. The browser suites read the profile's key from its data folder, and `pnpm test:live` and `pnpm seed` hand their children the key's file, never its value.

## The live suite (LT1)

Offline fakes cannot show what real providers do. The live suite moves one chat between Claude Haiku and a small open model on a RunPod pod, and back, then checks four things:

1. **Context carries across models.** Fact A is given to Haiku. The pod model (`Qwen/Qwen2.5-1.5B-Instruct` on vLLM) is asked for it. Fact B goes to the pod model and Haiku is asked for that.
2. **Haiku's prompt cache is read after switching back.** Turn 1 sends a long stable prefix of about 8,000 tokens. Haiku 4.5 caches nothing shorter than 4,096 tokens ([Anthropic, prompt caching, "Cache limitations"](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)), so the prefix is padded to roughly twice that. Turns 3 and 4 must show `cached_tokens > 0` on the receipt, and `GET /threads/:id/cache-state` must agree (a warm mark, `reported: true`).
3. **Receipts name the right payer.** Haiku: billing `key` with payer `anthropic`, or `credit` when the key is marked as the plan's monthly API credit. The pod: `rented`. The model that answered must be the one asked for, with no fallback.
4. **The pod is stopped at the end.** Whatever happens, a `finally` terminates the node and the run fails loudly if it cannot confirm it. The Controller's idle stop is also set to 30 minutes for the node as a backstop.

The spec is `tests/live/live.spec.ts`. It talks to Core's HTTP API with Playwright's `request` (the e2e suite already uses Playwright, so there is one toolchain, traces on failure and optional screenshots with `--shots`). It runs in a notebook called "Live tests (safe to delete)", which it moves to the Trash at the end. It never retries: a retry would spend money twice.

### What it costs

- **The model calls** are capped at **$2 per run**. Haiku is cheap: four short answers, one about 8,000-token prefix written once and read after, come to well under a cent or two. The cap is a hard limit, not a forecast.
- **The pod** is billed by RunPod at its hourly rate. The cheapest listed GPU is chosen (RTX A4000 class), and the run refuses a node over $0.60 an hour. It lives for the time it takes to load (up to 10 minutes) plus the four turns, so expect a few US cents.

### The cap and the guard

`pnpm test:live` starts Core with two variables:

- `ANCILE_LIVE_ALLOW`: a comma list of model ids, for example `anthropic/claude-haiku-4-5,node/qwen2.5-1.5b`. Core refuses every other model before anything is sent, with `e2e.real_model_blocked`. The offline models are always allowed. Claude Code is refused in both modes (the bridge never launches and the CLI is never found), as are the calls that bypass the gateway (image providers and the Jev reviewers). Background work that calls models (titles, memory, fact-check, auto-review, flows) goes through the same gateway, so it can only use the listed models and skips when refused.
- `ANCILE_LIVE_CAP_USD` (default 2): Core keeps a running total of what every call billed (`billed_usd`, else `cost_usd`) in that process. Before each call it refuses with `live.cap_reached` once the total, the calls still running and an estimate of the next call would pass the cap ([errors.md](errors.md)).

A model asked for by name answers alone in a live run: the chain behind it is dropped, so a failure fails the turn instead of moving the call to another model.

With neither variable set, nothing changes.

### Before you run it

1. Add an **Anthropic key** in **Settings → Keys → Anthropic**. If it comes from the Claude Console organisation that holds your Max or Team plan's monthly API credit, mark it as monthly credit there; the receipts then expect `credit`.
2. Add a **RunPod key** in **Settings → Models → Connect RunPod** (read and write on pods).
3. Close anything you are doing in NVX Ancile: the runner stops your everyday stack.

### Running it

```
pnpm test:live            # says what it will do, and stops
pnpm test:live --yes      # the real run
pnpm test:live --dry      # a free dry run on the test profile
```

Options: `--haiku <model id>`, `--cap <usd>`, `--shots`.

The runner checks both keys through `GET /api/v1/credentials`, which only says `set: true` or `false` and never shows a value. If a key is missing it refuses, before stopping anything. Then it runs `pnpm stop`, starts the stack with the live guard on your everyday ports (7700 and 7701), runs the spec, and always stops the stack it started. Start NVX Ancile normally afterwards with `pnpm start`. Its log is `.ancile/logs/test-live.log`.

### The dry run

`pnpm test:live --dry` runs the same spec against the test profile (`pnpm start:e2e`, ports 7800 and 7801) with `offline/test` standing in for both models and the Controller's sample provider standing in for RunPod. Cache assertions only check "reported or not reported", and the context check is skipped, because the offline model cannot prove either. It starts the test profile if it is not running, checks that the log says "Claude Code is off", and stops it afterwards.

## Recorded provider replies (fact-check web routes)

The parsers for the three fact-check web routes (`services/core/src/factcheck/web-models.ts`) are tested against real, redacted replies in `services/core/test/fixtures/web/<route>.json`. Tests replay them and never touch the network.

To refresh them, with the everyday stack running:

1. `POST /api/v1/diagnostics/web-record` arms the next web lookup of each route. It lives in memory only, expires after 10 minutes and keeps one reply per route. Nothing is recorded unless you arm it.
2. Run one fact-check with the web on. A route that is resting or has no key is skipped, so its file is simply missing.
3. `GET /api/v1/diagnostics/web-record` lists what was written, in `<data dir>/diagnostics/web/`.
4. Read each file. The key, call ids and encrypted blobs are masked and headers are never kept, but check anyway. Then copy the files to `services/core/test/fixtures/web/`.

## States gallery and layout check (LI1)

A dev-only page draws every registered component in every state, and an automated check measures what it draws. Nothing of it is in the app people install. The merge gate is `pnpm test:gallery`, run before every UI merge on Windows. Locally it runs Chromium only, to keep the run short; add WebKit with `--webkit` (or `ANCILE_GALLERY_WEBKIT=1`) when a change touches `backdrop-filter`, `clip-path` or the variable font. The `gallery` CI job runs Chromium and WebKit, one job each, on Linux, and is not a required check yet.

### Commands

| Command | What it does |
|---|---|
| `pnpm gallery` | The page, with hot reload, on `:7912`. Pick a story and a state; switch the world (Night or Day), the words (normal or hard), the dial profile and the anchor |
| `pnpm test:gallery` | Builds the gallery when a source is newer, serves it on `:7911` (or `ANCILE_GALLERY_PORT`), writes the list of stories, runs Chromium, exits with the verdict. With `CI` set it runs both engines |
| `pnpm test:gallery --only thread.composer,ui.menu` | Just these stories (`screen` is the app's routes, `faults` the checker's self-test). No baseline staleness for what did not run. The way to iterate |
| `--webkit` | Add WebKit to the local run (Chromium and WebKit). Same as `ANCILE_GALLERY_WEBKIT=1`. On Windows WebKit is slow at the default 8 browsers and the heavy stories (memory.entry, notify.toast, the materials story) can pass their 2 minutes: add `--workers 4`, and read a timeout as load before reading it as a fault (the baseline marks what comes and goes with load as `flaky`) |
| `--project chromium` or `webkit` | Exactly these engines, whatever else is set. CI names one per job |
| `--no-variants` | Skip Reduced motion, forced colours and the dial profiles |
| `--no-shots` | Skip screenshots (a failure still gets its boxed one) |
| `--seed 7` | Add one seeded random dial profile (the nightly sweep) |
| `--update-baseline` | Take this run in as `tests/gallery/baseline.json` |
| `--skip-build`, `--workers 2` | Use `dist-gallery` as it is; set the number of browsers |

**How a run is spread.** Each of the two workers keeps one page open for all its tests (`tests/gallery/lib/fixtures.ts`) and a second, its twin. A test measures its worlds, variants or anchors as jobs, two at a time, one on each page: most of a pass is the browser settling or waiting for a key, so a second tab costs far less than a second worker. `show()` resets the stores, the query cache, storage, the network mocks, the scroll and (in `lib/pass.ts`) the pointer, so a page can be reused. A test that fails gets new pages after it, and every 250 tests they are opened afresh. The run ends with "Worker time by step" (open, show, play, static, walk, shot) and the Tab stops walked. Screenshots in the contact sheet are JPEGs, not PNGs.

It runs on fixtures only. The page talks to no Core: a call to `/api/v1` is answered from what the story declared with `ctx.api()`, a call nobody declared gets a 404 in Core's own error shape and fails the cell, and anything to another origin, an EventSource or a WebSocket is refused. The server proxies `/api` to a closed port and the config refuses to start if a Core answers behind it. Ports: `:7911` (checks; `ANCILE_GALLERY_PORT` moves it, for a second run beside a stale one) and `:7912` (browsing, `pnpm gallery`). The runner and the config refuse 7700, 7701, 7800, 7801 and 7901 whatever the variable says.

### Writing a story

A story is `Name.stories.tsx` beside the component, a default export from `defineStories()` (`apps/cockpit/testbed/gallery/define.ts`). All ten standard states are required (loading, empty, error, partial, cancelled, offline, private, noKey, overBudget, modelUnavailable), each a state or `na('a reason of ten characters or more')`. Add states of your own freely. `minTile` is the smallest tile the component promises to work in, and it is tested at exactly that size, clipped.

`render(ctx)` runs once per show, after every store is reset. It gets:
- `ctx.str` and `ctx.num`: ordinary words and numbers, or (`data=hard`) the strings that break layouts: a 140-character title, a 60-character name with no break, German-style compounds, a 200-character URL, a long path, `1,234,567,890.12`, runs of `W` and `i`, stacked combining marks. Never type your own string for anything that can grow.
- `ctx.list(n)`: items, with a count for each set (1, 12 and 200 are the usual hard sizes).
- `ctx.api(method, path, reply, status?)` for a call to Core (`*` stands for one path segment; a reply may be a function, a promise or `never()`), and `ctx.query(key, data)` to seed the query cache (`{ stale: true }` backdates it). Fixtures that have a contract go through `fixture(Schema, value)`, so they cannot drift from what Core sends. `quietCore(ctx)` answers the shell's background calls; `coreError()` and `coreDown()` make a call fail in Core's words or not reach Core at all.
- `ctx.ago(ms)`: a time before the gallery's fixed clock (22 Oct 2026, 02:00 UTC). Random numbers are seeded per story.

`play` is a list of plain steps (click, right click, hover, focus, type, press, wait) run with real input by Playwright, and by the Play button for people; `page: true` aims one at a layer that was portalled out of the cell. A menu, popover, dialog, toast or the palette is a `stage`: it is drawn in the whole window, pinned at each corner and the centre, so it must flip and stay on screen at every edge.

Put a new component on the list in `apps/cockpit/test/galleryStories.test.ts`: a story that goes missing then fails the build.

### What is checked

Every state is drawn in tiles of 240, 360, 560 and 900 px (and its own `minTile`), on the normal and the hard words, in Night and Day, in a 1400 px window; window-wide states in windows of 400, 900, 1400 and 2560 px; and the app's own routes (`DEMO_ROUTES`) on the sample workspace in all four windows. Variants: Reduced motion, forced colours, and the dial profiles `max` (zoom 1.4, width 120, spacious, read size 20, system font, large targets, thick focus, underlined links), `min` (zoom 0.8, width 80, compact, read size 13) and `calm` (high contrast, reduced motion and transparency, lite). A story can ask for more with `meta.variants`: `vision-red-green`, `vision-blue-yellow` and `readable` (AC1), and `performance`, `beautiful` and `reduced-transparency` (Beautiful with the setting on) run every state in both worlds with `data-fid` set, and walk the Tab stops. `aperture.materials` uses all three (DX3); the Gallery bar has a Fidelity switch for browsing them. A play step `hold` keeps the pointer down (the `:active` look). Browser zoom of 200% is the same layout as half the window, so the 400 and 900 px windows stand for 800 and 1800 px at 200%.

| Rule | Fails when | Threshold, exemption |
|---|---|---|
| `spill` | a box leaves its container (inline always; block when the container clips), or text runs past the box that holds it | 1 px; the container scrolls on that axis |
| `clip` | text is cut off with no ellipsis or clamp, or an ellipsis leaves under 6 characters | scroll size over client size by 1 px |
| `overlap` | two content boxes (text runs, controls, images, icons) of different elements in one layer, neither inside the other, intersect | over 2 px each way. Backgrounds, borders, pseudo-elements and focus rings are not content. Menus, popovers, dialogs and toasts are layers, compared within themselves |
| `hscroll` | the page scrolls sideways | 1 px. Interface zoom is CSS `zoom` on `<body>`, whose `scrollWidth` is in zoomed units: the check scales it back |
| `onscreen` | a layer is outside the window less 8 px, is covered, or is taller than the window | 8 px |
| `text-size` | text under 13 px; meta (`<time>`, `data-text="meta"`, `*__meta`) under 12 px; badges and counters (`data-text="badge"`, `.tag`, `kbd`, `*badge*`) under 11 px | default and `max` profiles only |
| `focus` | Tab (up to 80 stops per cell) lands on a control with no ring (outline under 2 px and no shadow ring), a ring an ancestor clips, or a ring under 3:1 against its background. A ring outside a control's own `clip-path`, or past an ancestor's, is cut off and fails; draw it inside the box (an outline with a negative offset, or an inset shadow). Under forced colours it needs a real `outline`: a box-shadow ring is dropped | none |
| `backdrop` | more than 6 elements in one cell or screen have a `backdrop-filter` (DX3: blur is costly on weak GPUs; frosted glass is for bars and a few surfaces) | 6. Performance and Reduced transparency draw none |
| `tap` | a target is smaller than its floor: 24x24 for a fine pointer (WCAG 2.5.8, with its spacing exception), 40x40 for a coarse one (a touch variant runs at 400, 900 and 1400 px), 44x44 with `targets=large`. The size is what `elementFromPoint` reports as the target, so a hit area made by padding or a positioned pseudo-element counts | inline text links; disabled |
| `truncated` | text cut with an ellipsis or a line clamp that really is cut, with no `title`, no `data-tooltip` and no tooltip trigger on it or the three elements above it (DX5) | none; give it a title |
| `hover-only` | a control that a `:hover` rule reveals (opacity or visibility) and that is still hidden when it has keyboard focus: the check focuses it and looks (DX5) | none; reveal it on `:focus-within` too |
| `scroll-chain` | an inner scroll area that really overflows on the block axis and has `overscroll-behavior: auto`, so a flick at its end moves what is behind it (DX5) | none; use `contain` |
| `cursor` | an enabled button, tab, switch, checkbox, radio, summary or link with the plain arrow, or a disabled one with the pointing hand (DX5) | menu and listbox items, which use the arrow by design |
| `voice` | an em dash, "Click here", or a button that says "Submit" in UI text (DX5): a word list, no model | a lone dash as a "no value" placeholder; what people wrote (`data-user-text`), code, key caps |
| `voice-case` | **advisory.** A run of three to eight words that all start with a capital: title case (DX5) | proper names (NVX Ancile, Claude Code and so on) are removed first |
| `shift` | **advisory.** The height of a story's tile at 360 px differs by 8 px or more between `loading` and its loaded state (`meta.loaded`, else a state named loaded, ready, rest or default) (DX5) | none |
| `theme-flash` | **advisory.** A colour transition is still running one frame after an instant swap from Night to Day (DX5) | none |

**Opt-out:** `data-layout-ok="overlap the unread dot sits on the avatar corner by design"`: the rule (or `spill,clip`), then a reason of 12 or more characters. It covers the element and its children (either side of an overlap). A wrong rule or a missing reason is itself a fault. Every opt-out is listed in the report, and their number is capped in `tests/gallery/budget.json`, a ratchet like the bundle budget.

**Forced colours blocks** (AC1 landed, SB17). A fault only that variant shows fails the run. The variant repeats every layout fault of the base look, so a fault the base baseline already lists counts as known in it (`INHERITS_BASELINE` in `tests/gallery/config.mjs`), and the baseline does not list each twice. Aperture draws focus rings, status shapes, meters, the Usage chart and the mark in system colours there (`access.css`), and custom CSS cannot switch them off. `aperture.status-shapes` also runs every state in `meta.variants` `vision-red-green`, `vision-blue-yellow` (the colour-vision choices) and `readable` (the readable font at the widest letter spacing), in both worlds.

### The baseline

The first run found faults that are already in the UI. `tests/gallery/baseline.json` lists them, each with the row that owns the fix (`owners.json` decides the default). A fault that is not in it fails the run, and so does an entry that no longer shows, so the list only shrinks. Remove an entry in the change that fixes it; `pnpm test:gallery --update-baseline` rewrites the file, which is for taking in an intended change and nothing else.

### The report

The console, and GitHub annotations in CI, say one line per distinct fault (repeats across worlds and tiles are merged), with where it was seen and how to fix it:

```
FAIL thread.composer / mentionMenu / onscreen: .composer > div.composer__menu[role=listbox] (344x280 in a 1400x900 window) is 270px past the top gap
     at: stage-tl night hard, stage-tl day hard (chromium)
     fix: Flip or clamp the layer (collision padding 8) and cap its max-width and max-height to the window.
```

`gallery-report/` holds `index.html` (a contact sheet, failures first, offenders boxed in red, filters), `results.json` and `summary.md` (the job summary on GitHub). There are no pixel baselines: they would cost tens of megabytes of PNG per engine, be thrown away by every redesign, and only hold on one pinned image. Look at the sheet instead.

### Container queries

A component in a tile answers to the tile's width, not the window's.

1. A tileable component's root declares `container: <id> / inline-size` and changes layout only with `@container <id> (min-width: ...)`. Viewport `@media` is for the shell chrome (titlebar, rail, status bar, drawer as a sheet), `hover`, `pointer`, `prefers-*` and `forced-colors`. `test/containerQueries.test.ts` counts the viewport width rules in the app styles (39 today) and may only fall.
2. Bands, mobile first: 320, 480, 720. The tile widths 240, 360, 560 and 900 sit one per band. A story with its own breakpoints lists them and gets tiles at one below and at each.
3. The root fills its tile (`width: 100%; min-width: 0`): inline-size containment cannot size from content. Flex and grid children get `min-width: 0`, user text `overflow-wrap: anywhere`, truncation keeps the full text in a tooltip. A scrolling body keeps its header and composer pinned. Remember that `container-type` applies layout containment, so a `position: fixed` thing inside a tile is placed against the tile.
4. Portalled layers cannot see the tile: size them with the Radix available-size variables, collision padding 8, flip and shift, never `100vw` (interface zoom is CSS `zoom` on `body`).
5. WS4's tile keeps this contract: `container: tile / inline-size` and a definite width. The gallery's tile (`.g-tile`) stands in until it lands.

### Never in the app

The release build has no gallery input. `test/galleryIsolation.test.ts` fails if anything in `src/` but a story imports a story, the harness or Testing Library. `scripts/no-gallery.mjs` runs at the end of `pnpm build` and fails if `dist/` holds a file named `testbed`, `gallery.html` or `*.stories*`, or the sentinel string from `testbed/gallery/sentinel.ts`; it is tested on a clean and a poisoned fake dist. The gallery CI job runs it on the real release build.

### The checker can fail

`testbed/gallery/faults/` holds one deliberately broken component for each rule, a clean one and a reasoned opt-out. `tests/gallery/specs/faults.spec.ts` fails when the rule a fault is built to break is not reported, or when the clean one is. `GALLERY_SELFTEST_BLIND=spill,onscreen pnpm test:gallery --only faults` makes the checker blind to those rules to show it.

### DX5: done is checked by machine

A component is finished when this list passes. Everything below is checked on every run; nothing relies on someone remembering.

**The standing oversight list** is the rules table above: text cut off (`truncated`, with `clip` and `spill`), hover-only actions (`hover-only`), focus rings hidden or clipped (`focus`), layout jumping while loading (`shift`), a flash on theme change (`theme-flash`), scroll chaining (`scroll-chain`), the wrong cursor (`cursor`), and copy in the wrong voice (`voice`, `voice-case`). The browser cannot measure three of them reliably, so they are **advisory**: `shift` (which state counts as loaded is the story's word), `theme-flash` (frame timing differs by engine) and `voice-case` (title case is a guess). The report lists them and they never fail the run. The rest block, and `tests/gallery/config.mjs` (`ADVISORY_RULES`) is the list.

The five blocking rules run in the base look and in the neighbours pass only, not in every dial profile: they are about the component, and a profile would list each fault again. Each rule has a broken component and a clean twin in `testbed/gallery/faults/oversight.stories.tsx`; `faults.spec.ts` (one cell) and `checklist.spec.ts` (two states or two worlds) fail when a rule misses its fault or reports its twin. `GALLERY_SELFTEST_BLIND=truncated,cursor pnpm test:gallery --only faults` shows the self-test failing without them.

**The component checklist** is part of the design contract (UR3). A contract that declares a component also keeps `checklistGaps` (`packages/contracts/src/design-contract.ts`) empty:

- each core state (rest, hover, press, focus, disabled, loading, error, empty) is declared in `states`, or exempted;
- both worlds (`gallery.worlds`), at least two widths (`gallery.widths`) and three text sizes (`gallery.textSizes`, default min, normal and max, which the dial profiles draw);
- every state the story draws is a state the contract declares.

An exemption is `checklist: { exempt: [{ item: 'hover', reason: '…' }] }` with a reason of 12 or more characters; `item` is a core state, `themes`, `widths`, `text-sizes` or `drawn:<state key>`. Declaring a state and exempting it is itself a failure. The gallery runs it per contract (`contracts.spec.ts`), and `test/designChecklist.test.ts` runs it with no browser and shows it can fail. A reason that starts `TODO(phase-6)` is a deferral, not an answer: draw the state, declare it and delete the exemption.

**Neighbours** (`neighbours.spec.ts`). A story that lives in a pane (`meta.pane`, or listed in `PANE_STORIES` in `testbed/gallery/dims.ts`: the composer, the message, the approval card, the side panes) is also drawn in the middle of three real panes at each WS4 size class (240, 360, 560, 900 and 1280 px), with a real component either side, in a 1900 px window, in both worlds. The rules run over the whole cell and judge only the middle pane, so a neighbour's own faults stay its own. Faults carry the variant `neighbours`, and one the base look already lists is known in it (`INHERITS_BASELINE`). Only states without a `stage` or play steps are drawn.

**Safe defaults.** Every hook in `apps/cockpit/src/runtime/` draws with no provider: no query client, no tooltip provider, no `Pane`, and none of the shell's wiring (`useAttentionWire`, `startContext`, `startFidelity`). It answers with a quiet default, and `devWarn` (`runtime/safe.ts`) says once in development which wire is missing. `test/runtimeBare.test.tsx` renders each one bare and fails when a new hook is added with no line there.

**Done.** A story's `maturity: 'finished'` means every state is present or `na`, no baseline entry remains for it and every check passes in every cell. The reporter already holds a story to that: one marked `finished` that shows a fault, or still has a baseline entry, fails the run.

## Efficiency budgets (EF1)

`pnpm perf` measures what the whole app costs while it sits open and idle, how long it takes to be usable, and how much work the database does for each main route. It checks the numbers against `scripts/perf/budgets.json`, which holds the absolute budgets (EF1 §1).

It never touches your workspace or your everyday stack. It starts a Postgres of its own (instance `ancile-perf`, with `pg_stat_statements`), then Core, Knowledge and the Cockpit dev server on free ports above 7900 (never 7700, 7701, 7800, 7801 or 7911), in `.ancile/perf/`. The services get an environment built from nothing: no `.env`, no provider key from your shell, Claude Code off, the offline model on. Everything it starts is stopped, and its Postgres dropped, however the run ends; a run that was killed is cleaned up by the next one. Before the rest window opens it waits for work that follows the fixture to finish. The passage-context job (Admin, Automations, "Situate passages", one model-written line per passage whenever the computer is quiet, a few an hour with the offline model) is switched off in the run's own workspace, because it would run through the whole window and is work, not rest.

```
pnpm perf                        run, print the table, write perf-report.json
pnpm perf --report               also write perf-report.md, the summary to read before a release
pnpm perf --compare prev.json    fail on a number more than 10% worse than prev.json, or a new timer at rest
pnpm perf --enforce              fail when an absolute budget is over
pnpm perf --help                 every option (--duration, --label, --headed, --core=built, --skip=…)
```

### What it measures

| Measure | How |
|---|---|
| CPU and memory at rest, per process | A 60 s window with the Cockpit open on Home. The OS's own counters (Windows `Win32_Process`, Linux `/proc`, macOS `ps`), sampled every 5 s over each service's whole process tree. CPU is a percentage of **one** core. Postgres memory is what its processes own, not their shared buffers counted again |
| Cockpit main thread and GPU | Chromium's own counters (`Performance.getMetrics`, `SystemInfo.getProcessInfo`) |
| Timers at rest | A counter on the page that wraps `setInterval`, `setTimeout` and `requestAnimationFrame` and records the caller's stack. It lists every interval, every timeout that arms itself again and every frame loop, with the file and function that started it. Anything with a period under a minute is over budget |
| Start-up | Playwright: the later of "the shell (banner, navigation, main) is painted" and "Core has answered its first API call". Cold is a fresh profile, warm is a second visit. Measured on the dev server, and with `--core=built` also on the release Cockpit served by a built Core (build it first: `pnpm --filter @nvx/ancile-cockpit exec vite build`), which is the shape the budget is about |
| Database statements | `pg_stat_statements`, reset before each request: the statements behind the main GET routes, asked three times, middle count kept. At rest it also counts statements and writes per minute |
| N+1 | The routes are measured at two fixture sizes (3 notebooks, 20 threads, 10 sources, 9 notes; then three times that). A route whose count rises by at least three and by a quarter is growing with the data, and the report names its most repeated statement |
| Disk writes at rest | Linux: `/proc/<pid>/io` `write_bytes`. Windows: the process's write counter, which also counts pipes, so what a service printed is subtracted. macOS: not available (reported as such) |

What it cannot see yet is in the report's notes: the desktop shell's memory, compositor frames (EF1 §2 wants them from the gallery traces), and 10 open tiles (it measures Home).

### The rest of the loop

- **The timer counter** is `apps/cockpit/src/lib/perfTimers.ts`, switched on by `src/lib/perfBoot.ts` only in a dev server started with `VITE_ANCILE_PERF=1` (which `pnpm perf` does). In a release build the switch is a constant, so the counter is dropped; `apps/cockpit/scripts/no-perf.mjs` runs at the end of `pnpm build` and fails if any of it is in `dist/`.
- **Comparing** (`--compare`): a number fails when it is more than 10% worse **and** worse by more than the noise floor for its unit (`noise` in `budgets.json`), so a CPU reading of 0.20% going to 0.23% is not a regression. A timer that breaks the once-a-minute budget and was not in the earlier report fails; the same timer on another line does not. Reports from different machines are flagged, not trusted.
- **CI** runs `pnpm perf --core=built` on Linux in the `perf` job and keeps the last report as the baseline. It is not blocking yet. After EF1b the rest figures on the machine it was written on are inside every budget but one: the timers at rest are none, Core and the Cockpit's main thread are under 0.1% of a core, and no write statement reaches the database; what is left of "no disk writes" is Postgres' own housekeeping (a few tens of kilobytes a minute after the fixture's burst of rows). The first few CI runs show whether a Linux runner agrees. Before a release, a maintainer runs `pnpm perf --core=built --report --enforce` on a laptop (on battery and on mains) and a desktop, with `--label="Laptop A on battery"`, and reads the Markdown.
- **The checks can fail.** `scripts/perf/test/` plants an N+1 route and an over-fast timer and shows they are caught, and the comparison fails on a 15% regression and passes on 5%. `apps/cockpit/test/perfTimers.test.ts` plants `setInterval(…, 5000)` and finds it by its file.

## Ratchets and benchmarks (DX6)

- `packages/contracts/test/ratchets/`: five ratchets (long files, type escapes, blocking process starts, literal colours in Cockpit `.ts`, credential writes) against `baseline.json`, one count per file. Growth fails and names the file. A fall fails too, until you run `ANCILE_RATCHET=record` and commit the lower numbers. An allow-list entry needs a reason on its line. Each rule has a test that shows it can fail.
- `apps/cockpit/test/bench/`: four benchmarks (store write, signal write, status fold, tile resize) as a ratio to a calibration loop, compared with `budgets.json` (3 times tolerance). They skip when the calibration varies by more than 2.5 times between runs or when `ANCILE_BENCH=skip`. `ANCILE_BENCH=record` writes new numbers.
- `apps/cockpit/test/bench/keystroke-counts.json` and `keystrokeCounts.test.tsx`: what one key typed into Ctrl K costs, in counts and not seconds, so it means the same on any machine. The real Palette is drawn in jsdom over 10, 500 and 2,000 threads and the same budgets hold for all three: rows drawn again that looked the same (0), times one changed row is drawn (1), rows mounted (40), layout reads (2) and commits to settle (8). Each budget carries a one-line reason in the file. A budget that is no longer needed is lowered there.
- `services/core/test/redteam/intake/`: cases exported with Copy as test (SC11). Each runs through the real gate in Balanced and fails until the gate answers as wanted; remove the file once the fix has landed and the case is marked fixed.

## Layout and speed guards

Two scripts and one test hold the layout and the speed of the everyday screens: text that overlaps, a thread that jumps while it is read, a bar that stutters as you type. They run against a dev server or a build, never the everyday stack, and answer Core's API in the browser from a generated workspace (`apps/cockpit/scripts/lib/mixed-workspace.mjs`), so nothing real is read and no model is called.

| Command (from `apps/cockpit`) | What it holds |
|---|---|
| `pnpm perf:keystone` | The matcher's time per key: the 3,900-result corpus of `test/support/keystoneCorpus.ts`, built as a minified bundle and run in Chromium. Fails when a key costs over 16 ms warm (twice that cold). The ranking itself is pinned by `test/keystoneRankPinned.test.ts` and a seeded sweep against the old matcher (`keystoneMatchEquivalence.test.ts`); `PIN_WRITE=1` rewrites the pin for a deliberate change. |
| `node scripts/check-thread-overlap.mjs` | A 350-message imported thread of mixed shapes, read from the end to the first message and back at 1366, 1024 and 768 px: no row's drawn words sit on another's, and reading does not jump (over 10% of the scroll steps moving the row under the reading line by more than the scroll did fails). Needs a dev server: `COCKPIT_URL=http://127.0.0.1:8581`. Only text that is really drawn counts: boxes under a closed `<details>`, in a row the browser skips and in a clamped paste are not drawn (`NOCLIP=1` shows them). |

