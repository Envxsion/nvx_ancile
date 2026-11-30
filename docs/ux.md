# Keyboard and interaction

Ancile is built to be driven from the keyboard. Every action has a shortcut, the shortcuts are listed in the `?` sheet and beside each command in the palette, and they can be rebound in Settings → Keyboard.

## The keyboard map

`Mod` is `⌘` on a Mac and `Ctrl` elsewhere.

### Everywhere

| Keys | Does |
|---|---|
| `Mod K` | Command palette |
| `/` | Search |
| `?` | Shortcut sheet |
| `Esc` | Close the topmost layer. In the composer, leave it for navigate mode. |
| `Mod B` / `Mod Shift B` | Show or hide the sidebar / the side panel |
| `Mod Alt B` | Show or hide the status bar |
| `Mod Alt 0` | Reset layout: every panel and window back where a new install has it |
| `Mod .` | Focus mode (the sidebar and side panel away); any of the three keys above, or the grip, ends it |
| `g n` | Go to notebooks |
| `g t` | Go to threads |
| `g b` | Branch tree |
| `g i` | Notification centre |
| `g a` | Health |
| `g l` | Logs |
| `g w` | Flows |
| `g u` | Automations |
| `Mod Shift L` | Switch to the other theme (it writes Settings → Look → World, so it can be undone) |

### Lists

| Keys | Does |
|---|---|
| `j` / `k` | Next / previous |
| `Enter` | Open |
| `x` | Select (for bulk actions) |
| `#` | Archive |

### In the sidebar

| Keys | Does |
|---|---|
| `Space` | Select or unselect the thread you are on |
| `Shift` + `Down` / `Up` | Select a range as you move |
| `Ctrl` + `A` | Select every thread in the list, drawn or not |
| `Esc` | Clear the selection |
| `Ctrl` / `Cmd` click | Toggle one thread in the selection |
| `Shift` click | Open the thread or notebook in a new window; once threads are selected, select the range instead |
| `Shift` + `Enter` | Open the thread or notebook under the cursor in a new window |
| `Alt` + `Down` | Jump to the next thread that needs you |
| `U` | Undo the change in the notice on screen (moves, archives, deletes: ten seconds) |

Holding Shift over a thread or notebook swaps its time or count for the window mark, and a click that opens a window nudges the mark and holds a shade on the row for a moment (with reduced motion the nudge goes and the shade stays). The same action is in a thread's menu, in the palette's action panel (Tab on a result) and as the palette command "Open this thread in a new window", which opens the view you are on. In a browser it is a new tab; if the browser blocks it, a notice says to allow pop-ups.

Drag a thread, or a selection, onto a notebook to move it. A bar over the foot of the sidebar offers Move, Archive, Export and Delete for the selection, with one notice that names the count and one Undo. A thread that is answering is left where it is and named in that notice. Delete moves threads to the Trash, kept 30 days (sidebar, Archive, Trash; or Settings, Trash); only Empty Trash, which asks first, removes them sooner.

In the sidebar a pulsing dot means a thread is answering, an amber shield means it needs your decision (those threads gather at the top under Needs you), and a solid dot means an answer you have not opened yet. With reduced motion the pulsing dot is a still ring.

**The sidebar is a status board for Claude Code and lab threads.** Under Needs you sit, in this order, **Failed**, **Working**, **Ready to review** and **Done**, each with its count, none drawn empty, each sorted by when its threads entered that state. Needs you is anything that waits on a person (an approval, a rule's pause, a question, an interrupted or stalled run); Ready to review is a finished worktree run waiting for a merge decision, or an answer you have not opened; Failed is a run that failed or that Ancile lost; Done is everything over, newest eight first with "Show all". Chat threads keep their notebook and date groups. The states come from the agents board, so the two always agree. **Display** (the toggles button beside New thread) chooses Automatic (this), Status (every thread) or Notebook (the old grouping for everything), and which items a row's one quiet line carries: its project and, for a finished run waiting on a decision, its branch (a chat thread listed away from its notebook names the notebook), with what a run changed or how long since at the row's end. At rest the row's end shows that stat; on hover or focus it gives way to More in the same place, so the row never changes size. The same choices are in Settings → Look → Layout and bars.

### In a thread (navigate mode)

| Keys | Does |
|---|---|
| `j` / `k` | Next / previous message |
| `e` | Edit (creates a sibling) |
| `r` | Regenerate |
| `m` | Change model and regenerate |
| `b` | Branch from this message |
| `Shift B` | Beam this question: ask several models at once (Pro); on an answer, the question it answered |
| `f` | Fact-check |
| `w` | Why did the AI say this? |
| `c` | Copy |
| `n` | Save as a note |
| `Alt [` / `Alt ]` | Previous / next sibling |
| `i` or `Enter` | Back to the composer |

Every one of these works with the message's More menu closed; the menu lists the same actions with the same keys.

### Composer

| Keys | Does |
|---|---|
| `Enter` | Send |
| `Shift Enter` | New line |
| `/` at line start | Slash commands: `/model`, `/branch`, `/compact`, `/factcheck`, `/note`, `/research` |
| `@` | Mention a source, notebook, thread, model or memory file |
| `Mod .` | Stop generating |
| `↑` in an empty composer | Edit your last message |

The toolbar's three keys say what they do: **Attach** (files), **Image** and **Compare** each have their word beside the icon when the composer is wide enough (about 860 px with three chips, 520 with one), and are square keys with the name in a tooltip and for a screen reader when it is not. Every key on the bar is 32 px with a mouse and 44 on touch. The notebook picker, the model chip and the effort and thinking chips have a firm edge and a chevron: they open a menu.

**Compare models** (the button beside the attachments, in every thread, a Claude Code thread too) opens Beam with your draft as the question, to ask several models at once (Pro; without it, the dialog says what Beam is). The draft leaves the composer once the beam has started.

With **Slash and @ menus** off (Settings → Composer), `/` and `@` are plain text. Typing one says so above the composer, "Slash and @ menus are off, so / and @ are plain text.", with **Turn menus on**; Esc puts the line away for that draft.

Single-key shortcuts never fire while you're typing. Leave the composer with `Esc` to use them. This is the vim-like navigate mode, and the status bar shows `NAV` while it's on.

### Palette prefixes

| Prefix | Searches |
|---|---|
| `>` | Commands |
| `@` | Models |
| `#` | Notebooks |
| `~` | Threads and branches |
| `!` | Memory |
| `?` | Help |

## Interaction patterns

**The mark is a status light.** The shield in the titlebar shows what the AI is doing:

| Shield | State |
|---|---|
| Still, inner ring drifting | Idle |
| Halves breathing, ring turning quickly | Thinking |
| Core beating | Streaming |
| Halves closed in | Waiting for you to approve something |
| Grey | Offline |
| Red, shaking once | Something failed |

**Progress says what's happening.** For example "Extracting tables · page 14 of 52" or "Waking node · loading weights (about 40 s)". There are no bare spinners. Content that's loading shows a skeleton with the family's chalk wipe.

**An agent's steps are cards.** Each tool call is a one-line card: a rule and icon for its kind (a command, an MCP tool, a subagent, or any other tool, never in signal violet), what it did, its seconds while it runs, then how long it took and what came back in one short line (lines read, results found, the first line printed). A finished turn's steps fold to one line that says what was done, "Edited 4 files, ran 1 command, read 1 file, and searched twice · Worked for 1m 3s": files are counted by distinct path, and the answer itself is never in the fold. Pressing the line opens it and leaves the line where it was on screen. While an answer is written, "Working now" under it lists every step running, parallel calls too. All the timers on screen tick on one shared clock, and the seconds are never announced to screen readers.

**The composer's track.** What is true of a thread but does not stop you (a message waiting its turn, a context or plan limit nearing, what a model switch re-reads and costs, a sleeping node, another window showing the thread) is a small pill in one row that floats over the foot of the conversation, just above the message box. Each pill opens its whole notice, with its buttons, in a popover; three show, and a "+2" chip holds the rest. The box never moves for them: the row's height is reserved in the conversation's bottom padding with or without pills, so the last message is never under it. Only a notice that stops the next turn (the model is gone, a limit stopped Claude Code, a send was refused, an approval or a plan waits for your yes) stands above the box, one at a time, most urgent first; any other waits as the first pill in amber and takes the place when the first is dealt with. The pills are in the tab order before the box, Esc closes a popover, and a polite line tells a screen reader what arrives, once.

**Confirmation chains** for anything touching infrastructure: Requested → Acknowledged → In progress → Confirmed, each step lit as it's reported, with timestamps and the provider's words.

**Where things live (one home each).** Settings: the foot of the sidebar, `Ctrl ,` and the palette (not the top bar). The guide: the top bar, `G H` and the palette. The model and the context meter: the composer, not the status bar (`M` and `/model` open the same picker). The first steps: one start card on Home that shows the next step or two, ticks itself off and goes for good when the list is done or hidden (Hide card has an Undo); the guide's Getting started keeps the full list and brings the card back, and so does Settings → Hints and tips → Start card on Home. Health (services, Activity, diagnostics): Settings, and `G A`. Notifications: the top bar and `G I`. Flows and Automations: their rows in the sidebar, `G W`, `G U`. Old addresses still work: the `/admin/...` pages and the retired `/settings/<group>` pages redirect to the row that holds them (for example `/admin/grants` opens Settings, Privacy and permissions, and `/automations` opens Settings, Extensions and automations).

**Controls you can read (clarity pass).** An icon-only button is an `IconButton`: never under 32 px (44 px on touch), named by `label` (or `aria-label` where a `Tip` wraps it), and with `label` it shows its name and shortcut in a tooltip by default; a test fails on any icon-only button with no name. The chosen option of a `Segmented` choice is a raised plate with a hard edge and heavier words, never a tick or violet, and its edge holds 3:1 against the unchosen ground in every look. A group of related controls is an Aperture `Section` (title, one caption line, a hairline, spacing from `--sp-1` to `--sp-7` only).

**Settings layout.** Each essential setting is a section of its own, with its name and one line as the header; the folded sections are collapsible sections. The page is one centred column of about 920 px, two columns of sections from a 1440 px panel, with the list of groups beside it. A row that differs from its default says **Changed** (a word, never a dot) and offers **Reset** on hover or focus (always on touch); **Put back the defaults** stays in the page header. The frame-drop suggestion is one compact row: a sentence, one primary action, **Not now** and a close mark that ends it for good.

**Ctrl+K layout.** The bar is `min(720px, 90vw)` wide, starts at 8 vh, lists up to 58 vh and answers up to 85 vh, with the answer scrolling inside it between its head and its actions. The scope is a removable chip in the input row; **Filters** is a labelled chip in that row; the foot shows only the keys that work on the selected row; places that did not answer in time are a status line of their own with **Try again**.

**Optimistic, with rollback.** Sending, renaming, pinning, archiving, attaching, revoking a grant and editing memory appear instantly. If the server disagrees, the change rolls back with a toast that says why.

**Toasts** appear bottom-right and never block. At most three are shown; the rest go to the notification centre. Undo is offered wherever an action can be reversed, and `U` uses it. A move, an archive or a delete keeps its notice for ten seconds. Permission changes and anything that spends money ask first instead.

**Press feedback.** Rows, cards, chips and menu items all give the same small press (a step to 98.5% and a faint shade) without changing size; with reduced motion the step goes and the shade stays. While an answer arrives and you have scrolled up, a "New text below" pill with the live dot appears over the composer, above the track; it is announced once, politely, and a press brings you to the end.

**Hover actions** on every message: three, and More. Your own message shows edit, copy and branch; an answer shows copy, regenerate and branch. Everything else (fact-check, sources, the receipt, beam, save as a note, bookmark, regenerate with another model, the ways to copy, export, delete) is in the More menu, with the same words and the same keys, and every key works with the menu closed. The bar shows on hover, on keyboard focus anywhere in the message, and for the selected message on a screen with no hover.

**Empty states** say what to do, in one sentence with one button. For example: "No sources yet. Drop files here, paste a link, or pull in a past thread."

**Loading and failed reads.** A panel with nothing to show yet shows a labelled skeleton. A read that fails shows the failure in its own words (what happened, what to do, Copy debug info) with Try again, which asks again; a read always offers it, even for an error a retry may not fix, because asking again is harmless and Core may simply have restarted. An action's failure offers Try again only when the error says a retry can help. A refresh that fails while the last answer is on screen keeps it, with one slim line and Try again (Core not answering at all is the connection banner's to say). A failed read never shows an empty state ("No sources yet") or a way to make the first one in its place. In code: `LoadFailed` and `StaleNotice` in `apps/cockpit/src/ui/LoadFailed.tsx`, lent to Pro's screens through the kit.

**The address keeps the view.** A thread's side panel tab and selected message are in its address (`/t/<id>?panel=sources&m=<message>`; `panel` is `sources`, `notes`, `tree`, `evidence` or `repo`), and the filters on a page are in its address too (`/admin/logs?level=error&follow=0`, `/admin/traces?status=error`, `/admin/permissions?status=expired`, `/admin/memory?tab=history`, `/settings/keys?q=key`). Reload, Back, Forward and a copied link land on the same view. The keys are generic (`q`, `level`, `kind`, `since`, `status`, `scope`, `tab`, `follow`, `service`, `component`, `trace`, `key`, `file`) so a page that moves keeps its links; a value that is the page's default leaves the address, and a value the page does not know is the default. Changing a filter replaces the history entry (typing a search is one entry, written when typing pauses), so Back leaves the page rather than stepping through filters. A message named in the address scrolls to the middle of the screen and wears a ring once; a message you select yourself is written back without scrolling. A link to something deleted shows its Recently deleted entry with Restore, and a link to something you cannot see says so without naming it. In code: `lib/viewState.ts`, `lib/useFilters.ts`, `thread/threadUrl.ts`.

**You come back to where you left off.** After a reload or a week away, you get the same notebook, thread, branch and draft, and the scroll position is anchored to the message you were reading. Drafts save locally as you type and to the server every 3 seconds.

## Accessibility

- Every control is reachable and operable by keyboard, and focus is always visible (a 2 px signal ring, 3 px with Settings → Accessibility → Focus ring → Thick). Every ring reads `--focus-w` and `--focus-color`, or the `--focus-ring` shadows built from them, so the setting reaches all of them.
- Streaming replies are announced to screen readers a sentence at a time, not a token at a time.
- Status is never colour alone: fact-check underlines carry icons, and health dots carry text.
- Contrast is AA everywhere text goes. Every text token (`--fg` to `--mute-2`, `--placeholder`, `--signal-ink`, `--ok`, `--warn`, `--fail`, `--gilt`) holds 4.5:1 on every ground, on glass, and on a chip of its own colour, in dark and light, in each ground tint, accent, contrast, gilt mode and edition; text on the primary button and the gilt pill does too. `apps/cockpit/test/contrast.test.ts` reads the token CSS and checks every combination, so a token change that breaks it fails the build. Placeholders count as text. `--mute-3` is for rules, dots and gutters only, never text.
- **Motion** (Settings → Accessibility) decides for everything that moves; System follows the OS. It reaches the CSS as `data-motion` on `<html>` and Motion (the animation library) through `MotionPrefs`, so choosing Full keeps motion even if the OS asks for less, and choosing Reduced reduces it even if the OS does not. Reduced removes movement and keeps short fades: transforms, sizes, layout moves, springs and smooth scrolling stop, and CSS keyframe animations (spinners, pulses, shimmers, entrances) end at their last frame, while opacity and colour transitions and Motion's opacity still fade, capped at 120 ms in CSS. Components key their own reduced rules on `data-motion`, never on the media query. JS that moves something asks `useReducedMotion()` from `lib/motion.tsx`, never Motion's hook of the same name (that one reads only the OS). How things move is named by intent (Arrive, Withdraw, Lift and settle and the rest): see [motion.md](motion.md).
- **Transparency** on Reduced (or on System while the OS asks for less) makes glass solid and removes the grain. **Effects** (Advanced) does the same while Light, or, on Automatic, while the machine is struggling. When either is in force, Settings says so under Surfaces and Film grain, and links to the setting that did it.
- **Day and night** (Settings → Look → World) can change the theme on a schedule: set times, the sun (worked out from the time zone's main city, or a place you set, which stays on this computer) or the system. The change is a handover, not a switch: the surfaces ease across the transition length (an hour by default) and no text is under 4.5:1 at any minute of it, measured on rendered pixels (`tests/gallery/specs/light.spec.ts`). The one step that crosses the grey band is made only when nothing is dragged, no approval is open, Presentation mode is off and a hand has been still for three seconds; with Reduced motion it is one quiet fade. At rest the light moves once a minute at most, and not at all while the window is hidden.
- axe runs in the end-to-end suite on every route, in both themes.

## Layout

```
┌ titlebar ─ mark · NVX Ancile · notebook / thread ·························· Mod K ┐
├ rail ──────┬──────────── thread (72 characters wide, centred) ───────┬ drawer ─────┤
│ flows      │ TL;DR                                                    │ Sources     │
│ automations│ messages, hover actions                                  │ Tree · Why  │
│ notebooks  │ composer                                                 │ Evidence    │
│ threads    │                                                          │             │
├────────────┴──────────────────────────────────────────────────────────┴─────────────┤
└ status ─ usage · node ready $0.42/h · approvals 1 · health ● · NAV ──────────────────┘
```

The status bar keeps only what has no other home. The lamps at its right end (Agent, Network, Microphone, Camera, Private) each carry their word, and the sky dial sits inside the time. Every icon button in the title bar, the sidebar and the side panel says what it does (a tooltip with its key where it has one, and an aria-label) and is a 32 px target, 44 on touch.

At tablet width the drawer becomes a sheet and the rail an overlay. Phones work, but they aren't the target.

### Nothing can be lost

Every part of the shell that can be hidden can always be brought back, by at least three routes:

| Part | Grip where it was | Key | Ctrl+K | Also |
|---|---|---|---|---|
| Sidebar | a mark on the left edge of the main area | `Mod B` | Show sidebar | Title bar button and More menu; Settings button comes up in the title bar while the sidebar is away |
| Side panel | a mark on the right edge (beside a thread or a notebook, on a screen wide enough to dock it) | `Mod Shift B` | Show side panel | Panes button |
| Status bar | the strip along the bottom a hidden bar leaves | `Mod Alt B` | Show status bar | Settings → Look → Bottom bar; More menu |
| Focus mode | the sidebar's grip says "Leave focus mode" | `Mod .` | Leave focus mode | `Mod B` ends it too |
| Everything | | `Mod Alt 0` | Reset layout | Settings → Look → Reset layout; More menu in the title bar |

Reset layout shows the sidebar, side panel and status bar, puts their widths and the terminal's height back, restores the default workspace panes and brings every artifact window back at its default place. It leaves your settings (theme, zoom, type size) alone.

A saved arrangement is repaired when it is read, never trusted. Focus mode ends with the window it was set in. If the sidebar, the side panel and the status bar were all hidden, the sidebar comes back, and one notice says so. Narrowing the window under 820 px turns the sidebar into an overlay that starts closed; the choice made on the wide window waits (`railWide`) and comes back with it, so narrowing and widening a window never loses the sidebar.

The interface zoom (`appearance.zoom`, `Mod =`/`Mod -`) is CSS `zoom` on the body, and `100dvh` inside it is zoomed too: the shell's height is `100dvh / --ui-zoom`. At 125% it used to be a quarter taller than the window, which pushed the sidebar's foot (Archive, Settings) and the status bar out of sight.

## What was recovered (DR1)

After NVX Ancile stops unexpectedly, a quiet row under the title bar says so once ("Kept: 2 answers, 1 draft and 1 run"), with the lists behind **Review** and **Dismiss**. It shares the notice row with the safe mode banner and draws nothing after a clean stop. It claims "waiting on you" from the arbiter as a badge, so it takes no bold move. An answer that was streaming keeps what arrived and reads **Interrupted at 4:12 pm** with **Continue from here**: a new turn with the partial answer as its parent, never the earlier question sent again. A draft that differs from Core's copy after a crash is decided quietly when one only adds to the other; otherwise a line above the composer offers **Keep this device's**, **Keep the other** and **Keep both**, and the one not chosen is kept as a copy. A draft edited in two windows is the newer one's when you return to a window, and the other text is kept as a copy with **Restore my text**. After two unclean starts in ten minutes the row offers **Start in safe mode** and **Start normally**. Settings › Storage and history › Backups shows "Last tested restore: Tue 4:10 pm, passed", or what failed and what to do.
