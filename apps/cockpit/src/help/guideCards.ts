/**
 * ------------------------------------------------------------------
 *  Title    |  Guide: cards, panes and windows
 *  Ref      |  ST1 (stale audit, 25 Nov)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The two guide pages for the 0.2.0 features that had
 *           |  none: cards a model shows (surfaces), and panes,
 *           |  windows, hidden panes and the agents board.
 *  How      |  coreGuide.ts spreads these into its "More features"
 *           |  chapter, so they are in the guide, its search and the
 *           |  What is new page like any other page. Kept apart
 *           |  because coreGuide.ts is at its line limit (DX6).
 * ------------------------------------------------------------------
 */

import type { Article } from './articles';

export const CARD_AND_PANE_ARTICLES: Article[] = [
  {
    id: 'cards',
    title: 'Cards in an answer',
    summary: 'Forms, charts, plans and more, shown instead of a long reply.',
    keywords:
      'surface card form choices chart table timeline figures plan changes schedule memory compare action a2ui view spend runs',
    related: ['palette', 'approvals', 'usage'],
    body: `When a model needs you to choose, fill something in or look at your own numbers, it can show a **card** instead of a long reply. A card is small and typed: the model says what it means and NVX Ancile draws it, so a card looks the same whichever model sent it.

### What a card can be

- **Choices** and **form** ask you something. You answer on the card and the model reads your answer.
- **Compare** sets a few things side by side. **Action** offers something NVX Ancile can do next; pressing it is your own act and goes through the permission gate like any other.
- **Chart, table, timeline** and **figures** show your own spend, runs, cache and usage. NVX Ancile fills in the data and writes the headline under it, so the model never sees or sends a number.
- **Plan** follows a plan as the run works, and **changes** lists the files a run changed, to merge, keep or undo.
- **Schedule** proposes something to run regularly and **memory** proposes something to remember. Nothing is created until you press **Create** or **Keep in place**.

### Try one without a model

Press **Ctrl K** and type \`spend by model this week\` or \`my runs today\`. The chart or table is drawn from your own records and no model is asked. **Open as a thread** keeps it.

### Good to know

Every card says where it came from, such as "Asked by the model" or "From NVX Ancile". A card in a private notebook stays on this computer. A model's words on a card are only ever shown as text, so a source cannot dress a request up as an approval.`,
  },
  {
    id: 'panes',
    title: 'Panes, windows and layouts',
    summary: 'Tile threads and tools, float one as a window, fold it away.',
    keywords:
      'workspace pane window float tile split stack fold minimise maximise layout agents board hidden panes terminal side panel',
    related: ['navigate', 'palette'],
    body: `The middle of NVX Ancile is a workspace of **panes**. The screen you opened is always one; beside it you can put the side panel's tabs (Sources, Notes, Tree and more), the terminal, other threads, Activity, Usage and the **agents board**.

### Arranging panes

With more than one pane, each has a head with its tabs. Hover the head for its menu: split, maximise, fold into the bar, stack as a tab, open in a new window, layouts and close. Drag a tab or a pane by its head to move it. **Ctrl Alt** with an arrow moves between panes. The agents board lists what every agent is doing, in four columns, and opens from **Open the agents board as a pane** in Keystone.

### Windows

Any pane can float over the tiles: choose **Float as a window** in its menu, or press **Ctrl Alt F** (the same key tiles it back). Move a window by its head and size it from an edge. **Minimise** sends it to the status bar as a card, and pressing the card brings it back. A window stays wholly inside the workspace, so it cannot be lost off an edge.

### Closed and hidden panes

A pane you close, fold or minimise waits as a small card in the status bar and in the **Panes** button in the title bar, which shows while anything is hidden. Choose one to show it, or run **Show the pane I hid** in Keystone. Closing a pane offers Undo for a few seconds.

### Layouts

**Writing**, **Coding** and **Research** are ready-made. **Save this layout** keeps your own, a notebook can keep its own, and **Reset layout** returns to the default. Under 1100 px the workspace keeps one pane, and the others open from the Panes button.`,
  },
];
