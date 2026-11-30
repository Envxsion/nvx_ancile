/**
 * ------------------------------------------------------------------
 *  Title    |  Chips and quick controls
 *  Ref      |  CX1 §3 · ST1 §5.9 · CX1b
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Which settings the composer's chips and the quick
 *           |  settings panel are views of, and which row "Make
 *           |  default" writes. A chip holds no value of its own: it
 *           |  names a row of the settings registry and reads and
 *           |  writes that, so two chips on one setting cannot
 *           |  disagree.
 *  How      |  CHIPS maps a chip to the row it shows (`setting`, at
 *           |  the scope it lives in) and the row in Models › Defaults
 *           |  that "Make default" writes (`makeDefault`). Each row is
 *           |  named by the few facts a chip needs (where it lives in
 *           |  Settings, how risky it is, where it may differ), so the
 *           |  composer's chips load without the registry's rows; a
 *           |  test checks every fact against the registry itself.
 *           |  QUICK_CONTROLS lists the panel's rows in order.
 *  Note     |  Who may change a row is `canChange` (settings-
 *           |  changes.ts): privacy and safety rows are read-only
 *           |  outside the Ancile window, with the reason on hover.
 *           |  `mayChange` here is the same rule in one line, and a
 *           |  test checks they agree.
 * ------------------------------------------------------------------
 */

export const CHIP_IDS = ['model', 'effort', 'thinking', 'scope'] as const;
export type ChipId = (typeof CHIP_IDS)[number];

/** The facts of a registry row that a chip's menus need, without loading the registry. */
export interface ChipRow {
  /** The registry id, `<group>.<name>`. */
  id: string;
  /** Where it opens in Settings: the group and the row's address in it. */
  group: string;
  address: string;
  /** Its words ("Effort"). */
  label: string;
  risk: 'normal' | 'privacy' | 'safety';
  /** The narrower places its value may differ in. */
  allows: readonly ('notebook' | 'thread')[];
}

export interface ChipDef {
  id: ChipId;
  /** The registry row the chip shows. */
  setting: ChipRow;
  /** The narrowest place the chip's value lives in. */
  scope: 'thread' | 'notebook';
  /** The Models › Defaults row "Make default" writes; null: there is no default to make (a limit is never made wider). */
  makeDefault: ChipRow | null;
}

const EFFORT: ChipRow = {
  id: 'models.effortDefault',
  group: 'models',
  address: 'effortDefault',
  label: 'Effort',
  risk: 'normal',
  allows: ['notebook', 'thread'],
};
const THINKING: ChipRow = {
  id: 'models.thinkingDefault',
  group: 'models',
  address: 'thinkingDefault',
  label: 'Extended thinking',
  risk: 'normal',
  allows: ['notebook', 'thread'],
};
const DEFAULT_MODEL: ChipRow = {
  id: 'models.defaultModel',
  group: 'models',
  address: 'defaultModel',
  label: 'Default model for new threads',
  risk: 'normal',
  allows: [],
};

export const CHIPS: readonly ChipDef[] = [
  {
    id: 'model',
    setting: {
      id: 'models.threadModel',
      group: 'models',
      address: 'threadModel',
      label: 'Model for this thread',
      risk: 'normal',
      allows: [],
    },
    scope: 'thread',
    makeDefault: DEFAULT_MODEL,
  },
  { id: 'effort', setting: EFFORT, scope: 'thread', makeDefault: EFFORT },
  { id: 'thinking', setting: THINKING, scope: 'thread', makeDefault: THINKING },
  {
    id: 'scope',
    setting: {
      id: 'privacy.scope',
      group: 'privacy',
      address: 'scope',
      label: 'What a notebook or thread may use',
      risk: 'safety',
      allows: ['notebook', 'thread'],
    },
    scope: 'thread',
    makeDefault: null,
  },
];

export const chipById = (id: ChipId): ChipDef => CHIPS.find((c) => c.id === id) as ChipDef;

/** The quick settings panel, top to bottom (ST1 §5.9). The last is a view of the open notebook, not a control. */
export const QUICK_CONTROLS = [
  'look.world',
  'look.effects',
  'look.focusMode',
  'privacy.presentation',
  'notifications.dnd',
  'privacy.privateNotebook',
] as const;
export type QuickControlId = (typeof QUICK_CONTROLS)[number];

/** May a person change a row of this risk from a window that does (or does not) hold the paired session? */
export const mayChange = (risk: ChipRow['risk'], fromWindow: boolean): boolean =>
  risk === 'normal' || fromWindow;

/** The scope of a value, in words ("This thread"). */
export function scopeWords(scope: 'thread' | 'notebook' | 'everywhere' | 'device'): string {
  switch (scope) {
    case 'thread':
      return 'This thread';
    case 'notebook':
      return 'This notebook';
    case 'device':
      return 'This computer';
    default:
      return 'Everywhere';
  }
}
