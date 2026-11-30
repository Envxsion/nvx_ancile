/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery dimensions
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  Every axis the gallery varies, as constants: the
 *           |  worlds, the fidelity, the data sets, the tile widths and
 *           |  the window widths. The gallery page and the Playwright
 *           |  runner (tests/gallery) both read this file.
 *  How      |  WORLDS maps a world to `data-theme` and the look it
 *           |  wears (`data-look`): Night is Basalt and Day is Lime
 *           |  plaster, and every story runs in those two. The other
 *           |  six themes (TT1) are THEME_WORLDS, which only the
 *           |  themes spec draws (tests/gallery/specs/themes.spec.ts),
 *           |  on THEME_SURFACES at THEME_WINDOWS. FIDELITIES are the values of
 *           |  `data-fid` (DX3): the run draws Balanced everywhere and
 *           |  a story can ask for the others (`meta.variants`).
 *           |  Nothing else in the gallery names a world.
 *  Note     |  No imports: the runner loads this file in Node.
 * ------------------------------------------------------------------
 */

export const WORLDS = [
  { id: 'night', theme: 'dark', look: 'basalt', label: 'Night' },
  { id: 'day', theme: 'light', look: 'lime', label: 'Day' },
] as const;
/** The other six themes, each a world of its own for the themes spec. Not in WORLDS, so no other run draws them. */
export const THEME_WORLDS = [
  { id: 'ivory-silk', theme: 'light', look: 'ivory-silk', label: 'Ivory silk' },
  { id: 'sandstone', theme: 'light', look: 'sandstone', label: 'Sandstone' },
  { id: 'chalk-paper', theme: 'light', look: 'chalk-paper', label: 'Chalk paper' },
  { id: 'obsidian', theme: 'dark', look: 'obsidian', label: 'Obsidian' },
  { id: 'ember', theme: 'dark', look: 'ember', label: 'Ember' },
  { id: 'maroon-silk', theme: 'dark', look: 'maroon-silk', label: 'Maroon silk' },
] as const;
export type WorldId = (typeof WORLDS)[number]['id'] | (typeof THEME_WORLDS)[number]['id'];
export const ALL_WORLDS: readonly { id: WorldId; theme: 'dark' | 'light'; look: string; label: string }[] = [
  ...WORLDS,
  ...THEME_WORLDS,
];
/** The worlds every story runs in: Night and Day, as before. */
export const WORLD_IDS: readonly WorldId[] = WORLDS.map((w) => w.id);

/**
 * What the themes spec draws, in all eight themes: a thread message, Settings at Look, an approval card and the
 * question rail. `state` is the story state shown; the widths are the window's.
 */
// TODO(phase-6): the left rail (shell/Rail.tsx) has no story yet; "the rail" here is the thread's question rail.
// Add `shell.rail` when UO1 rebuilds the rail, then list it below.
export const THEME_SURFACES = [
  { label: 'thread', story: 'thread.message', state: 'partial' },
  { label: 'settings-look', story: 'settings.screen', state: 'empty' },
  { label: 'approval-card', story: 'approvals.card', state: 'gated' },
  { label: 'rail', story: 'thread.question-rail', state: 'partial' },
] as const;
export const THEME_WINDOWS = [400, 900, 1400] as const;

export const FIDELITIES = ['performance', 'balanced', 'beautiful'] as const;
export type Fidelity = (typeof FIDELITIES)[number];

export const DATA_SETS = ['normal', 'hard'] as const;
export type DataSet = (typeof DATA_SETS)[number];

/** Tile widths, one inside each container band (under 320, 320 to 479, 480 to 719, 720 and up). */
export const TILE_WIDTHS = [240, 360, 560, 900] as const;
/** Window widths, as CSS pixels. 200% browser zoom is the same layout at half the width. */
export const WINDOWS = [400, 900, 1400, 2560] as const;
export const WINDOW_HEIGHT = 900;
/** The container bands components are written to, mobile first (`min-width`). */
export const BANDS = [320, 480, 720] as const;

/**
 * Neighbours (DX5): a component that lives in a pane is drawn in the middle of three real panes at each of these
 * widths (the size classes slim, narrow, medium, wide and vast), with a real component in the panes either side.
 */
export const NEIGHBOUR_WIDTHS = [240, 360, 560, 900, 1280] as const;
/** The width of each pane beside the one under test. */
export const NEIGHBOUR_SIDE = 240;
/** The window the neighbours pass runs in: wide enough for the vast pane and both neighbours. */
export const NEIGHBOUR_WINDOW = 1900;
/** What the side panes show, in order (the one under test is left out): stories and the state to draw. */
export const NEIGHBOUR_FILL = [
  { id: 'thread.message', state: 'partial' },
  { id: 'sources.card', state: 'partial' },
  { id: 'thread.composer', state: 'partial' },
] as const;
/** The components that live in panes: the composer, the message, the approval card and the side panes. */
export const PANE_STORIES = [
  'thread.composer',
  'thread.message',
  'approvals.card',
  'sources.card',
  'thread.question-rail',
  'drawer.task-panel',
  'drawer.note-editor',
  'tags.panel',
  'workspace.sidespace',
] as const;

export const ANCHORS = ['tl', 'tr', 'bl', 'br', 'centre'] as const;
export type Anchor = (typeof ANCHORS)[number];

/** The ten states every story covers, as a state or `na` with a reason. */
export const STANDARD_STATES = [
  'loading',
  'empty',
  'error',
  'partial',
  'cancelled',
  'offline',
  'private',
  'noKey',
  'overBudget',
  'modelUnavailable',
] as const;
export type StandardState = (typeof STANDARD_STATES)[number];
export const MIN_NA_REASON = 10;

/** Where the gallery page lives, and the reserved ports (never 7700, 7701, 7800, 7801 or 7901). */
export const GALLERY_PATH = '/testbed/gallery.html';
export const GALLERY_DEFAULT_PORT = 7911;
export const GALLERY_DEV_PORT = 7912;
/** The stacks' ports. The gallery refuses all of them, whatever ANCILE_GALLERY_PORT says. */
export const STACK_PORTS: readonly number[] = [7700, 7701, 7800, 7801, 7901];

/**
 * The port `pnpm test:gallery` serves on: `ANCILE_GALLERY_PORT`, else 7911. Throws on a value that is not a port or
 * is one of the stacks' (tests/gallery/run.mjs keeps a copy of this rule, because it cannot import TypeScript).
 */
export function galleryPort(raw?: string): number {
  if (raw === undefined || raw === '') return GALLERY_DEFAULT_PORT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1024 || n > 65535)
    throw new Error(`ANCILE_GALLERY_PORT is "${raw}", which is not a port between 1024 and 65535.`);
  if (STACK_PORTS.includes(n))
    throw new Error(
      `ANCILE_GALLERY_PORT is ${n}, one of the stacks' ports (${STACK_PORTS.join(', ')}). The gallery never touches a workspace.`,
    );
  return n;
}

/** Read from the environment, which only a Node process (the runner, Playwright) has: the page never asks. */
export const GALLERY_PORT = galleryPort(
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.ANCILE_GALLERY_PORT,
);

/** The words that may follow `data-layout-ok=` (the rule the opt-out is for). */
export const OPT_OUT_RULES = [
  'spill',
  'clip',
  'overlap',
  'hscroll',
  'onscreen',
  'text-size',
  'focus',
  'tap',
  'backdrop',
] as const;
export type RuleId = (typeof OPT_OUT_RULES)[number];
export const MIN_OPT_OUT_REASON = 12;
