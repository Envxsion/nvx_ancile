/**
 * ------------------------------------------------------------------
 *  Title    |  The workspace layout
 *  Ref      |  WS1, WS4 (spec WS4a) · DESIGN §13.10
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What the tiler stores: a split tree whose leaves are
 *           |  tab groups, a ratio per split, pinned boundaries, the
 *           |  focused pane, a maximised pane, panes folded into
 *           |  the bar, and (WS5a) floating windows. One schema for
 *           |  the saved state (Core's ui-state `workspace`, and a
 *           |  last-good copy in this browser) and the exported file.
 *  How      |  Version 3. Version 2 is the tiler without windows (a v2
 *           |  layout has none); version 1 is the shell before the
 *           |  tiler: a right-hand drawer of a width and a terminal
 *           |  dock of a height. `migrateLayout` turns either into
 *           |  version 3. A pane is named by its surface id (`view`,
 *           |  `terminal`, `usage`, `activity`, `agents`, `panel:<tab>`,
 *           |  `thread:<id>`, `pick:<n>`), never by words a person wrote.
 *           |  A window holds one surface, in pixels of the workspace
 *           |  as it was when it was placed; the Cockpit clamps it into
 *           |  the room it has now (the saved rectangle is kept).
 *  Note     |  The tree model follows Orca's tab-group layout (MIT,
 *           |  Lovecast Inc.; NOTICE.md): written afresh here, no code
 *           |  copied. The operations live in the Cockpit
 *           |  (apps/cockpit/src/workspace/tree.ts).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

export const WORKSPACE_VERSION = 3 as const;
/** The ui-state key Core keeps the saved state under. */
export const WORKSPACE_STATE_KEY = 'workspace';
/** At most this many panes (tab groups) in one layout, and tabs in one group. */
export const MAX_GROUPS = 24;
export const MAX_TABS = 24;
export const MAX_SAVED = 20;
export const MAX_NOTEBOOK_LAYOUTS = 50;
/** At most this many floating windows in one layout. */
export const MAX_WINDOWS = 12;
/** A split never gives either side less than this share; the tiler's minimums do the real work. */
export const RATIO_MIN = 0.05;
export const RATIO_MAX = 0.95;

/** The side panel's tabs (the drawer before the tiler). */
export const PANEL_KINDS = ['sources', 'notes', 'tree', 'evidence', 'task', 'repo'] as const;
/**
 * The side space's panes (UX1a): cited (the sources and citations of the answer in view), why (IL1a's
 * content), steps (the run's steps). They are not drawer tabs: they show beside a thread whatever the drawer says.
 */
export const SIDE_PANEL_KINDS = ['cited', 'why', 'steps'] as const;
export type SidePanelKind = (typeof SIDE_PANEL_KINDS)[number];
export type PanelKind = (typeof PANEL_KINDS)[number];

const SURFACE =
  /^(view|terminal|activity|usage|agents|panel:(sources|notes|tree|evidence|task|repo|cited|why|steps)|thread:[A-Za-z0-9_-]{1,64}|pick:[0-9]{1,6})$/;
/**
 * A pane's content. `view` is the screen the address opened; there is always exactly one. `pick:<n>` is a new,
 * empty pane that offers what to open in it (after Split right).
 */
export const SurfaceId = z.string().regex(SURFACE, 'not a surface the tiler knows');
export type SurfaceId = z.infer<typeof SurfaceId>;
export const isSurfaceId = (s: string): boolean => SURFACE.test(s);

const NodeId = z.string().regex(/^[gs][0-9]{1,6}$/, 'a node id is g<n> or s<n>');

export const TabGroup = z
  .object({
    kind: z.literal('group'),
    id: NodeId,
    tabs: z.array(SurfaceId).min(1).max(MAX_TABS),
    active: SurfaceId,
  })
  .strict();
export type TabGroup = z.infer<typeof TabGroup>;

/** `row` puts `a` left of `b`; `column` puts `a` above `b`. `ratio` is `a`'s share. */
export interface SplitNode {
  kind: 'split';
  id: string;
  dir: 'row' | 'column';
  ratio: number;
  /** Pinned: the tiler keeps this split where you put it (you can still move it). */
  pinned?: boolean | undefined;
  a: LayoutNode;
  b: LayoutNode;
}
export type LayoutNode = TabGroup | SplitNode;

export const SplitNode: z.ZodType<SplitNode> = z.lazy(() =>
  z
    .object({
      kind: z.literal('split'),
      id: NodeId,
      dir: z.enum(['row', 'column']),
      ratio: z.number().min(RATIO_MIN).max(RATIO_MAX),
      pinned: z.boolean().optional(),
      a: LayoutNode,
      b: LayoutNode,
    })
    .strict(),
);
export const LayoutNode: z.ZodType<LayoutNode> = z.lazy(() => z.union([TabGroup, SplitNode]));

export const Side = z.enum(['left', 'right', 'up', 'down']);
export type Side = z.infer<typeof Side>;

/** A pane folded into the bar, and where it goes back to. */
export const FoldedPane = z
  .object({
    tabs: z.array(SurfaceId).min(1).max(MAX_TABS),
    active: SurfaceId,
    /** A surface that was beside it, and on which side of that surface it sat. */
    near: SurfaceId.nullable(),
    side: Side,
  })
  .strict();
export type FoldedPane = z.infer<typeof FoldedPane>;

export const WINDOW_STATES = ['normal', 'minimised', 'maximised'] as const;
export type WindowState = (typeof WINDOW_STATES)[number];

/**
 * WS5a: a surface in a window of its own, over the tiles. `x`, `y`, `w`, `h` are pixels in the workspace; `state`
 * `maximised` fills the workspace and the rectangle stays as the one it restores to; `minimised` sits in the bar.
 * The windows are listed bottom to top: the last is in front.
 */
export const FloatingWindow = z
  .object({
    surface: SurfaceId,
    x: z.number().int().min(-20000).max(20000),
    y: z.number().int().min(-20000).max(20000),
    w: z.number().int().min(1).max(20000),
    h: z.number().int().min(1).max(20000),
    state: z.enum(WINDOW_STATES).default('normal'),
  })
  .strict();
export type FloatingWindow = z.infer<typeof FloatingWindow>;

export const WorkspaceLayout = z
  .object({
    version: z.literal(WORKSPACE_VERSION),
    root: LayoutNode,
    focus: SurfaceId.nullable().default(null),
    /** The pane shown alone, by a surface in it (group ids change as the tree changes). */
    maximised: SurfaceId.nullable().default(null),
    folded: z.array(FoldedPane).max(MAX_GROUPS).default([]),
    windows: z.array(FloatingWindow).max(MAX_WINDOWS).default([]),
  })
  .strict();
export type WorkspaceLayout = z.infer<typeof WorkspaceLayout>;

/** Version 2: the tiler before windows. Kept so a layout saved before WS5a still reads. */
export const WorkspaceLayoutV2 = z
  .object({
    version: z.literal(2),
    root: LayoutNode,
    focus: SurfaceId.nullable().default(null),
    maximised: SurfaceId.nullable().default(null),
    folded: z.array(FoldedPane).max(MAX_GROUPS).default([]),
  })
  .strict();
export type WorkspaceLayoutV2 = z.infer<typeof WorkspaceLayoutV2>;

/** Version 1: the shell before the tiler. */
export const WorkspaceLayoutV1 = z.object({
  version: z.literal(1),
  drawer: z
    .object({
      width: z.number().min(200).max(1200).default(384),
      tab: z.string().default('sources'),
    })
    .default({ width: 384, tab: 'sources' }),
  terminal: z.object({ height: z.number().min(80).max(2000).default(300) }).default({ height: 300 }),
});
export type WorkspaceLayoutV1 = z.infer<typeof WorkspaceLayoutV1>;

/** The window a version 1 layout is read against, to turn pixels into shares. */
/** The middle of the shell at 1440 x 900 with the sidebar open: the drawer and the terminal were sized against it. */
const V1_BOX = { width: 1174, height: 860 };
const clampRatio = (r: number) => Math.min(RATIO_MAX, Math.max(RATIO_MIN, Math.round(r * 1000) / 1000));

/**
 * Any stored or imported layout as version 3, or null when it is not one. Version 2 has no windows, so it gains
 * an empty list. Version 1 becomes the shell it described: the screen, the side panel docked right at its
 * width, the terminal docked at the bottom.
 */
export function migrateLayout(raw: unknown): WorkspaceLayout | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = (raw as { version?: unknown }).version;
  if (v === WORKSPACE_VERSION) {
    const p = WorkspaceLayout.safeParse(raw);
    return p.success ? p.data : null;
  }
  if (v === 2) {
    const p = WorkspaceLayoutV2.safeParse(raw);
    return p.success ? { ...p.data, version: WORKSPACE_VERSION, windows: [] } : null;
  }
  if (v === 1) {
    const p = WorkspaceLayoutV1.safeParse(raw);
    if (!p.success) return null;
    const tab = (PANEL_KINDS as readonly string[]).includes(p.data.drawer.tab)
      ? p.data.drawer.tab
      : 'sources';
    const panels = ['sources', 'notes', 'tree', 'evidence'].map((k) => `panel:${k}`);
    if (!panels.includes(`panel:${tab}`)) panels.push(`panel:${tab}`);
    return {
      version: WORKSPACE_VERSION,
      root: {
        kind: 'split',
        id: 's1',
        dir: 'column',
        ratio: clampRatio(1 - p.data.terminal.height / V1_BOX.height),
        a: {
          kind: 'split',
          id: 's2',
          dir: 'row',
          ratio: clampRatio(1 - p.data.drawer.width / V1_BOX.width),
          a: { kind: 'group', id: 'g1', tabs: ['view'], active: 'view' },
          b: { kind: 'group', id: 'g2', tabs: panels, active: `panel:${tab}` },
        },
        b: { kind: 'group', id: 'g3', tabs: ['terminal'], active: 'terminal' },
      },
      focus: 'view',
      maximised: null,
      folded: [],
      windows: [],
    };
  }
  return null;
}

/** A layout of any version on its way in (a stored state, an import): read as version 3 where it can be. */
const AnyLayout = z.preprocess((raw) => migrateLayout(raw) ?? raw, WorkspaceLayout);

export const SavedLayout = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,40}$/),
    name: z.string().trim().min(1).max(60),
    layout: AnyLayout,
  })
  .strict();
export type SavedLayout = z.infer<typeof SavedLayout>;

/** What Core keeps under ui-state `workspace`, and this browser keeps as its last good copy. */
export const WorkspaceState = z.object({
  /** A version 2 state (the tiler before windows) is read too: its layouts gain an empty window list. */
  version: z
    .union([z.literal(2), z.literal(WORKSPACE_VERSION)])
    .transform((): typeof WORKSPACE_VERSION => WORKSPACE_VERSION),
  /** When it was last changed, in ms: the newer of Core's copy and this browser's wins. */
  at: z.number().int().nonnegative(),
  current: AnyLayout,
  /** Layouts that notebooks keep for themselves, by notebook id. */
  notebooks: z.record(z.string().max(64), AnyLayout).default({}),
  saved: z.array(SavedLayout).max(MAX_SAVED).default([]),
  /**
   * UX1a: what was docked in the side space, by `<notebook id or *>@<display class>`, as the surfaces in
   * order. An intent, not a size: a wider screen's choice reflows on a smaller one.
   * TODO(phase-6): Pro seam.
   */
  sides: z.record(z.string().max(80), z.array(SurfaceId).max(8)).default({}),
});
export type WorkspaceState = z.infer<typeof WorkspaceState>;

/** The exported file. Threads are left out: a layout is an arrangement, not a list of conversations. */
export const LAYOUT_FILE_KIND = 'nvx-ancile-layout' as const;
export const WorkspaceFile = z.object({
  kind: z.literal(LAYOUT_FILE_KIND),
  version: z.number().int().positive(),
  name: z.string().trim().min(1).max(60),
  layout: z.unknown(),
});
export type WorkspaceFile = z.infer<typeof WorkspaceFile>;

export type LayoutFileError = 'workspace.import_invalid' | 'workspace.import_too_new';

/** Read an exported layout file: its name and layout, or the error code that says why not. */
export function readLayoutFile(
  text: string,
): { ok: true; name: string; layout: WorkspaceLayout } | { ok: false; code: LayoutFileError } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, code: 'workspace.import_invalid' };
  }
  const f = WorkspaceFile.safeParse(raw);
  if (!f.success) return { ok: false, code: 'workspace.import_invalid' };
  if (f.data.version > WORKSPACE_VERSION) return { ok: false, code: 'workspace.import_too_new' };
  const layout = migrateLayout(f.data.layout);
  return layout ? { ok: true, name: f.data.name, layout } : { ok: false, code: 'workspace.import_invalid' };
}
