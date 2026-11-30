/**
 * ------------------------------------------------------------------
 *  Title    |  Ready-made layouts
 *  Ref      |  WS1 (Writing, Coding, Research)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The layouts a person can pick without arranging
 *           |  anything, and the one Reset layout returns to.
 *  How      |  Plain layouts, plus what each shows when picked (the
 *           |  side panel, the terminal), since whether those are
 *           |  open is the shell's own state. Default is the shell as
 *           |  it was before the tiler: the screen, the side panel on
 *           |  the right, the terminal along the bottom.
 * ------------------------------------------------------------------
 */

import { migrateLayout, WORKSPACE_VERSION, type WorkspaceLayout } from '@nvx/contracts/workspace';
import { group, normalise } from './tree';

export type PresetId = 'default' | 'writing' | 'coding' | 'research';

export interface Preset {
  id: PresetId;
  name: string;
  /** One line under its name in the menu. */
  what: string;
  layout: WorkspaceLayout;
  show: { panels: boolean; terminal: boolean };
}

const layout = (root: WorkspaceLayout['root']): WorkspaceLayout =>
  normalise({ version: WORKSPACE_VERSION, root, focus: 'view', maximised: null, folded: [], windows: [] });

/** The shell before the tiler, read through the version 1 migration so the two can never differ. */
export const DEFAULT_LAYOUT: WorkspaceLayout = migrateLayout({ version: 1 }) as WorkspaceLayout;

export const PRESETS: readonly Preset[] = [
  {
    id: 'writing',
    name: 'Writing',
    what: 'The thread with your notes beside it.',
    layout: layout({
      kind: 'split',
      id: 's1',
      dir: 'column',
      ratio: 0.68,
      a: {
        kind: 'split',
        id: 's2',
        dir: 'row',
        ratio: 0.64,
        a: group('g1', ['view']),
        b: group('g2', ['panel:notes', 'panel:sources', 'panel:tree', 'panel:evidence']),
      },
      b: group('g3', ['terminal']),
    }),
    show: { panels: true, terminal: false },
  },
  {
    id: 'coding',
    name: 'Coding',
    what: 'The thread, its task and sources, and the terminal below.',
    layout: layout({
      kind: 'split',
      id: 's1',
      dir: 'column',
      ratio: 0.64,
      a: {
        kind: 'split',
        id: 's2',
        dir: 'row',
        ratio: 0.66,
        a: group('g1', ['view']),
        b: group('g2', ['panel:sources', 'panel:notes', 'panel:tree', 'panel:evidence']),
      },
      b: group('g3', ['terminal']),
    }),
    show: { panels: true, terminal: true },
  },
  {
    id: 'research',
    name: 'Research',
    what: 'Sources and evidence on one side, notes below them.',
    layout: layout({
      kind: 'split',
      id: 's1',
      dir: 'column',
      ratio: 0.68,
      a: {
        kind: 'split',
        id: 's2',
        dir: 'row',
        ratio: 0.56,
        a: group('g1', ['view']),
        b: {
          kind: 'split',
          id: 's3',
          dir: 'column',
          ratio: 0.58,
          a: group('g2', ['panel:sources', 'panel:evidence', 'panel:tree']),
          b: group('g4', ['panel:notes']),
        },
      },
      b: group('g3', ['terminal']),
    }),
    show: { panels: true, terminal: false },
  },
];

export const presetById = (id: string): Preset | undefined =>
  id === 'default'
    ? {
        id: 'default',
        name: 'Default',
        what: 'The thread, the side panel and the terminal.',
        layout: DEFAULT_LAYOUT,
        show: { panels: true, terminal: false },
      }
    : PRESETS.find((p) => p.id === id);
