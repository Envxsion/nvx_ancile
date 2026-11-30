# NVX Ancile Cockpit

The keyboard-first workspace UI for NVX Ancile: Vite 7, React 19, TanStack Router and Query, Zustand, Radix primitives, cmdk and Motion. It is styled with plain CSS on the APERTURE tokens (`@nvx/aperture`). There is no Tailwind and no component kit, so nothing looks like a framework default.

```bash
pnpm --filter @nvx/ancile-cockpit dev        # http://localhost:7701, proxies /api to Core on :7700
pnpm --filter @nvx/ancile-cockpit test       # unit + component tests (jsdom)
pnpm --filter @nvx/ancile-cockpit test:boot  # the fast boot suite
pnpm --filter @nvx/ancile-cockpit build      # typecheck, then build to dist/ (Core serves it); fails if any of the gallery is in dist/
pnpm gallery                                 # the states gallery, http://127.0.0.1:7912/testbed/gallery.html (dev only, no Core)
pnpm test:gallery                             # the layout check over every story and screen (see docs/testing.md)
```

## Demo data

You don't need the backend to review the design. When Core isn't reachable (a network failure, or the dev proxy answering 502/504), every hook in `src/lib/data.ts` returns fixtures from `src/fixtures/demo.ts`. The status bar then says **Demo data**. Real API errors are never masked; only "nothing is listening" falls back.

The fixtures are a notebook about a depot battery retrofit. Its suppliers, surveys and figures are fictional. It includes:
- a thread with three answer versions
- citations, and claims in each of the three verdict states
- a model fallback
- an approval that is waiting on you, with the mark in its *ask* state
- health, compute, grants, memory and log data for the admin screens

Sending a message in demo mode shows it on screen with an Undo toast and says plainly that nothing was sent.

## Speed

What keeps the Cockpit quick, and what holds it there:

| Area | How | Held by |
|---|---|---|
| First download | Settings, Admin, Setup, Notebook and the `ancile://` screens load per route; overlays and drawer panels load after the shell (`ui/lazyHost.tsx`); markdown and its parser load on demand (`ui/Markdown.tsx`) | `scripts/bundle-budget.mjs` runs after `vite build` and fails the build if the entry and its static imports pass the limits set in the script. Lower the budget when a split lands; raise it only with a reason in the change. Motion loads its features after first paint (LazyMotion), and the receipt, a flow's teamwork fold and Claude Code's bar load on demand, preloaded when idle with sized placeholders. Most of the entry is libraries (React DOM, zod, router, query, Motion core, Radix); see the budget script's header for the measured split |
| A streamed token | Each message row reads its own run (`thread/MessageList.tsx`, `thread/liveOverlay.ts`); the screen reads only status, model and error; following and announcing sit in `StreamEffects`; the composer is memoised and gets stable props | `test/threadStream.test.tsx` counts renders per token |
| Long threads | A row far from the screen goes back to its text at its measured height (`thread/LazyRow.tsx`): found by the browser's find, jumped to by `#message-id`, never taken while it holds focus | `test/threadWindow.test.tsx` |
| Hover | Hovering or focusing a thread or notebook link fetches its data after 150 ms, via the route loaders (`lib/prefetch.ts`); the palette does the same for the highlighted item | `test/prefetch.test.tsx` |
| Big graphs | ELK runs in a Web Worker (`lib/elk.ts`), with the main thread as the fallback | `test/elkWorker.test.ts` |
| Long rail | Past 300 rows, long lists draw a window (`shell/WindowedList.tsx`); headings, pinned rows and notebooks are always drawn | `test/railWindow.test.tsx` |

To put numbers on it, with the dev server up: `node scripts/perf-long-thread.mjs` (a 150-turn thread and a 1,000-thread rail, DOM nodes and heap after reading to the top; `COCKPIT_URL` can point at `vite preview`) and `node scripts/perf-layout.mjs` (a 500-node layout, on the page and in the worker).

## Layout

```
titlebar 44px   mark (live state) · NVX Ancile · breadcrumb · palette · theme · notifications
rail 248px      notebooks → their threads, loose threads, admin       ([ to toggle)
main            raised sheet (--lift) set into the chrome frame (--chrome)
drawer 384px    Sources · Tree · Why · Evidence                       (] to toggle)
status 30px     model · context meter · GPU node · demo flag · decisions waiting · health
```

At 1100 px and below, the drawer becomes a sheet over a scrim. At 820 px and below, the rail becomes an overlay.

## Component inventory

| Area | Files | Story | Notes |
|---|---|---|---|
| Shell | `app/AppShell.tsx`, `shell/{Titlebar,Rail,Drawer,StatusBar}.tsx` | `shell.status-bar` | Grid frame, global bindings, overlays mounted once |
| Thread | `thread/{ThreadView,Message,MessageActions,Composer,Claims}.tsx` | `thread.composer`, `thread.message` | Scroll restored by message id; hover/focus actions; sibling switcher; fallback footnote; claim underlines with icons |
| Models | `thread/WhoAnswers.tsx`, `engines/ModelMenu.tsx` | `engines.model-chip` | The chip that says who answers, and the picker with every reason a model cannot be chosen |
| Sources and memory | `sources/SourceCard.tsx`, `memory/MemoryBrowser.tsx` | `sources.card`, `memory.entry` | Progress in words; the file list and one file's entries |
| Drawer panels | `drawer/{SourcesPanel,TreePanel,WhyPanel,EvidencePanel}.tsx` | none yet | Context levels; compact branch outline (h/j/k/l when focused); "why" chain; evidence for and against |
| Palette | `palette/Palette.tsx` | `palette.command` | `>` commands, `@` models, `#` notebooks; Backspace on an empty query leaves the scope |
| Keys | `keys/{registry,dispatch,ShortcutsOverlay}.ts(x)` | none yet | One table of bindings; sequences; paused while typing or under a dialog |
| Trust | `approvals/ApprovalDialog.tsx`, `compute/ConfirmationChain.tsx` | `approvals.card` | Pattern suggestions narrowest-first and editable; critical actions can't be remembered; four-link chain with failure and fix |
| Feedback | `notify/{Toaster,Center}.tsx`, `state/notify.ts` | `notify.toast` | At most three toasts, hover pauses, undo; centre keeps history (`g i`) |
| Primitives | `ui/{Icon,primitives,ErrorState,LoadFailed,Menu,controls}.tsx`, `help/{Hint,Term}.tsx`, `routes/settings/rows.tsx` | `ui.state-kit`, `ui.menu`, `ui.popover`, `settings.row` | Line icons on a 16 grid; Kbd/Tip read the keymap; chalk-wipe skeletons; ApiError rendering with "Copy debug info" |
| Screens | `routes/{Home,Thread,Notebook,Setup}.tsx`, `routes/admin/*` | checked by `pnpm test:gallery` on the sample workspace | Six-step first run; 13 admin sections |
| Plumbing | `lib/{api,sse,query,data,format,types}.ts` | not a component | traceparent on every call; resumable SSE (`?after=seq`, jittered backoff); IndexedDB-persisted query cache |

A component with a story is drawn in every state, in tiles and windows, in both worlds, by the layout check. A new component gets a `*.stories.tsx` beside it in the change that adds it (docs/testing.md, States gallery).

## Keymap

Single keys never fire while you type or while a dialog is open. `mod` means ⌘ on macOS and Ctrl elsewhere. Press `?` in the app for the same table: it's generated from `src/keys/registry.ts`.

| Keys | Action |
|---|---|
| `mod+k` | Command palette |
| `/` | Search |
| `?` | Shortcuts |
| `Esc` | Close the top layer, or leave the composer |
| `[` / `]` | Toggle sidebar / side panel |
| `mod+shift+o` | New thread |
| `m` | Change model |
| `mod+shift+l` | Switch theme (to the other one; back to following the system when that matches it) |
| `g n` `g t` `g b` `g a` `g l` `g i` | Notebooks, threads, branch tree, admin, logs, notifications |
| `j` / `k` / `Enter` | Move and open in lists |
| `i` | Back to the composer |
| `e` `r` `b` `f` `w` `c` `s` | Edit, regenerate, branch, fact-check, why, copy, sources (on the message you're on) |
| `alt+[` / `alt+]` | Previous / next version of a message |
| `h` `j` `k` `l` | Walk the branch tree when it has focus |

The boot suite fails if two bindings that can be live at the same time share a key or a sequence prefix.

## Design rules this app keeps

- Signal violet is spent only on focus, the primary action, live state and the active path. It's never decoration and never a status colour.
- Depth comes from the lift ladder and hairlines. Only raised objects (popovers, dialogs, toasts) cast a shadow.
- Anek Latin for words, Martian Mono only for data: ids, costs, counts, times, patterns.
- Copy is sentence case, plain and specific, in British spelling. Errors say what happened and what to do, and never apologise.
- Claim states are never shown by colour alone.
- Reduced motion is honoured, and every control is reachable by keyboard.
- The theme follows the OS until you choose, and the inline boot script prevents a flash of the wrong ground. The boot test checks that it matches `@nvx/aperture`.
