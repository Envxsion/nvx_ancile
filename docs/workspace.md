# The workspace: panes, docks and layouts

The middle of NVX Ancile is a workspace of panes. The screen you opened is always one of them; beside it you can put the side panel's tabs (Sources, Notes, Tree, Evidence, Task, Repo), the terminal, other threads, Activity and Usage. Rows WS1 (docking) and WS4 (tiling), Free half.

## What you see

- **One pane** looks exactly as NVX Ancile always did: no head, no tabs.
- **More than one pane:** each pane has a head with its tabs. Hover a head for its menu (`…`): Split right, Split down, Maximise, Fold into the bar, Dock, Stack as a tab of its neighbour, Pin the split beside it, Open in a new window, Layouts, Close.
- **The side panel** is a pane of tabs docked on the right. `Ctrl+Shift+B` shows or hides it and `Alt+1` to `Alt+3` pick its tab, as before. Drag its tabs anywhere.
- **The terminal** docks at the bottom. `Ctrl+`` shows or hides it.
- **Hidden panes** (closed, folded, minimised, or the side panel switched off) wait as small cards in the status bar and in the **Panes** button in the title bar, which shows while anything is hidden. Choose one to show it, or press Ctrl+K and run Show the pane I hid. Closing a pane says so and offers Undo for a few seconds.
- **Under 1100 px, and on a tablet,** the workspace keeps one pane. The side panel and the terminal slide over as before; other panes open from the **Panes** button in the title bar.

## Moving things

- **Drag** a tab, or a pane by the empty part of its head. Outlines show where it can land: beside a pane, on it as a tab, docked at an edge of the workspace, or folded into the bar (drop it on the status bar). Esc puts it back.
- **Gutters** between panes resize them. Drag, or focus one and use the arrow keys; double-click shares evenly. A pinned split (from the pane menu) is one the tiler leaves alone.
- **Keys** (all `Ctrl+Alt`, so typing, the composer, the terminal and Ctrl+K keep theirs; `Cmd+Alt` on a Mac):

| Keys | Does |
|---|---|
| Ctrl+Alt+← → ↑ ↓ | Move to the pane on that side |
| Ctrl+Alt+N / P | Next / previous pane |
| Ctrl+Alt+L | Back to the pane you used last |
| Ctrl+Alt+Shift+← → ↑ ↓ | Move this pane that way (it swaps with its neighbour, or docks at that edge) |
| Ctrl+Alt+\ | Split right |
| Ctrl+Alt+- | Split down |
| Ctrl+Alt+T | Stack this pane as a tab of its neighbour |
| Ctrl+Alt+U | Take this tab out into a pane of its own |
| Ctrl+Alt+Enter | Maximise or restore |
| Ctrl+Alt+M | Fold into the bar |
| Ctrl+Alt+W | Close this tab |
| Ctrl+Alt+] / [ | Make this pane larger / smaller |
| Ctrl+Alt+F | Float this pane as a window, or tile the window back |
| Ctrl+Alt+. / / | Next / previous window |
| Ctrl+Alt+R | Bring back the window you minimised last |
| Ctrl+Alt+Shift+H J K L | Snap this window left, down, up, right |

Split on a pane with one tab opens a new, empty pane that offers what to open in it: a side panel tab, the terminal, Activity, Usage or one of your recent threads.

## Windows

Any pane can float as a window over the tiles: pane menu → **Float as a window**, or `Ctrl+Alt+F`. Nothing floats until you float it.

- **Move** a window by its head; **size** it from an edge or a corner. While you hold it, the place it will land is outlined: the left or right edge of the workspace is that half, a corner is that quarter, the middle of the top edge is the third under the pointer, and near another window's edge it lines up with it (a thin line shows where). Hold **Shift** to see the tiles' own drop targets instead: letting go tiles the window back there. Esc puts it back.
- **Minimise** sends it to the status bar as a card; press the card and it comes back where it was. **Maximise** fills the workspace, and **Restore** (or a double click on the head) returns it to the size it had.
- **Keys:** with a window in focus, `Ctrl+Alt+Shift` and an arrow moves it 32 px, `]` and `[` make it larger or smaller, `M` minimises it, `Enter` maximises or restores it, `W` closes it. `Ctrl+Alt+Shift+H` (and `L`, `K`, `J`) snap it to a half, then a third, then two thirds; up and down on a half make a quarter.
- A window never goes under its pane's minimum, and it always stays wholly inside the workspace, so it cannot be lost off an edge or hang past one. In a smaller window, or on another display, it is drawn smaller and comes back to the size you gave it when there is room.
- Windows are part of a layout: **Save this layout** keeps them, and a notebook that keeps its own layout keeps its windows. A minimised window, or one wholly behind another, is not drawn; one whose thread was deleted says so, as a pane does. Under 1100 px, and on a tablet, windows do not float: they are tabs in the **Panes** sheet.

## When the window gets small

No pane is ever drawn smaller than its minimum. Minimums depend on what the pane is for (a thread 360 px, a side panel 240 px, the terminal 320 by 160) and grow with your reading size and density. When there is not room for everything, the tiler first moves splits you have not pinned; then the pane short of room stacks as a tab of its neighbour, or folds into the bar when its only neighbour is the screen you opened. It says what it did in one quiet line in the status bar, with Undo when one of your changes caused it. The arrangement you made is kept: make the window larger and it comes back.

## Layouts

- **Writing, Coding and Research** are ready-made (pane menu → Layouts, or Ctrl+K).
- **Save this layout** keeps the arrangement under a name.
- **Keep this layout for a notebook:** that notebook brings its own layout whenever you are in it, and your usual one comes back when you leave.
- **Export** writes the arrangement to a file (`nvx-ancile-layout-<name>.json`, version 3, with its windows; threads are left out). **Import** reads one, adds it to your layouts and uses it, with Undo.
- **Reset layout** returns to the default: the screen, the side panel on the right, the terminal along the bottom.

Layouts are kept in Core (ui-state `workspace`) with a last good copy in this browser; the newer wins at start. A private notebook's own layout stays on this computer.

## Open in a new window

"Open in a new window" opens a pane on its own: a thread at its own address; anything else as `?pane=<surface>` (for example `/?pane=usage`). In the desktop app that is an operating system window (the same path as Shift+click). A window opened that way shows that one pane and saves no layout.

## For developers

- The model is `apps/cockpit/src/workspace/tree.ts` (pure; every operation returns a new layout and `normalise` keeps the rules), `geometry.ts` (rectangles and focus moves), `room.ts` (fit to the room and what to draw), `zones.ts` (drop targets) and `moves.ts` (each move with its words). The schema is `packages/contracts/src/workspace.ts`.
- A surface is `view`, `terminal`, `activity`, `usage`, `agents`, `panel:<tab>`, `thread:<id>` or `pick:<n>`. Surfaces are drawn in one flat, keyed list, so moving a pane never remounts it.
- Each pane is a `Pane` (UR1): a `tile` container with its size class written on it. Write pane content with `@container tile (...)`.
- Each pane is a `KeyGate` (`apps/cockpit/src/keys/gate.ts`): with two threads open, a thread's own keys reach the pane in use.
- The keys and actions are in the action registry: `packages/contracts/src/workspace-actions.ts` (the keyed moves join `KEY_ACTIONS`, the layout actions `ALL_ACTIONS`). `runLayoutAction(id)` (`workspace/commands.ts`) runs a layout action by id; the moves run through their `pane.*` key bindings.
- The core (`Workspace.tsx`, the layout, the room and the surfaces) is in the first download; the heads, gutters, keys and menus (`WorkspaceChrome.tsx`), every pane but the screen (`PaneContent.tsx`), the drag code and its layer, the dialogs and the Panes sheet load after.
- `TODO(phase-6): Pro seam.` The hooks are in `workspace/store.ts` (`persist`) and `tree.ts` (`open`, which places a surface).
- Windows (WS5a): the model is `windows.ts` (a layout's windows, bottom to top; raise, minimise, maximise, the clamp, what is drawn and what is suspended; it does not import the tree, the tree imports it), `windowMoves.ts` (float, tile back, snap and step, with their words), `snap.ts` (halves, thirds, quarters and other windows' edges), `windowKeys.ts` (the keys; with a window in focus the pane keys act on it), `windowDrag.ts` (moving and sizing by pointer) and `WindowFrame.tsx` (the head, the edges, the guides; a chunk). Windows are drawn in the same flat keyed list as the tiles, so a surface never remounts when it floats or tiles back. The schema is version 3 in `packages/contracts/src/workspace.ts`; version 2 reads as version 3 with no windows.
- `TODO(phase-5): DK2, EA1` - windows across monitors with the desktop app, and extension apps in windows. `TODO(phase-6): Pro seam.`
- `TODO(phase-5): UX1` - layouts kept by display setup (`useDisplayKey()`, docs/layout.md) above notebooks.
