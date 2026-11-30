/**
 * ------------------------------------------------------------------
 *  Title    |  The tiler's keys and actions
 *  Ref      |  WS4 (spec WS4a §2) · KB1 · CX1 action registry
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Every move the tiler makes by keyboard, as a registry
 *           |  action with its key, so the `?` overlay, Keystone and
 *           |  the menus read one place.
 *  How      |  WORKSPACE_KEY_BINDINGS joins the keymap (key-actions.ts)
 *           |  and WORKSPACE_KEY_ACTIONS the key actions
 *           |  (key-actions-registry.ts), the same shape as the terminal's.
 *           |  The layout actions with no key (presets, save, reset,
 *           |  export, import) are LAYOUT_ACTIONS, in ALL_ACTIONS
 *           |  beside the key actions: Keystone lists them, no object
 *           |  menu draws them.
 *  Note     |  All on Ctrl+Alt (Cmd+Alt on a Mac), so typing, the
 *           |  composer, the terminal and Ctrl+K keep their keys. This
 *           |  file imports nothing at run time: the keymap is in the
 *           |  first download.
 * ------------------------------------------------------------------
 */

import type { Action } from './actions';
import type { KeyBinding } from './key-actions';

interface PaneKey {
  binding: string;
  action: string;
  keys: string;
  label: string;
  icon: string;
}

const KEYS: readonly PaneKey[] = [
  {
    binding: 'pane.focusLeft',
    action: 'focus-pane-left',
    keys: 'mod+alt+arrowleft',
    label: 'Move to the pane on the left',
    icon: 'chevronLeft',
  },
  {
    binding: 'pane.focusRight',
    action: 'focus-pane-right',
    keys: 'mod+alt+arrowright',
    label: 'Move to the pane on the right',
    icon: 'chevronRight',
  },
  {
    binding: 'pane.focusUp',
    action: 'focus-pane-up',
    keys: 'mod+alt+arrowup',
    label: 'Move to the pane above',
    icon: 'arrowUp',
  },
  {
    binding: 'pane.focusDown',
    action: 'focus-pane-down',
    keys: 'mod+alt+arrowdown',
    label: 'Move to the pane below',
    icon: 'arrowDown',
  },
  {
    binding: 'pane.focusNext',
    action: 'focus-pane-next',
    keys: 'mod+alt+n',
    label: 'Move to the next pane',
    icon: 'arrowRight',
  },
  {
    binding: 'pane.focusPrev',
    action: 'focus-pane-previous',
    keys: 'mod+alt+p',
    label: 'Move to the previous pane',
    icon: 'chevronLeft',
  },
  {
    binding: 'pane.focusLast',
    action: 'focus-pane-last',
    keys: 'mod+alt+l',
    label: 'Go back to the pane you used last',
    icon: 'undo',
  },
  {
    binding: 'pane.moveLeft',
    action: 'move-pane-left',
    keys: 'mod+alt+shift+arrowleft',
    label: 'Move this pane or window to the left',
    icon: 'grip',
  },
  {
    binding: 'pane.moveRight',
    action: 'move-pane-right',
    keys: 'mod+alt+shift+arrowright',
    label: 'Move this pane or window to the right',
    icon: 'grip',
  },
  {
    binding: 'pane.moveUp',
    action: 'move-pane-up',
    keys: 'mod+alt+shift+arrowup',
    label: 'Move this pane or window up',
    icon: 'grip',
  },
  {
    binding: 'pane.moveDown',
    action: 'move-pane-down',
    keys: 'mod+alt+shift+arrowdown',
    label: 'Move this pane or window down',
    icon: 'grip',
  },
  {
    binding: 'pane.splitRight',
    action: 'split-pane-right',
    keys: 'mod+alt+\\',
    label: 'Split right',
    icon: 'panelRight',
  },
  {
    binding: 'pane.splitDown',
    action: 'split-pane-down',
    keys: 'mod+alt+-',
    label: 'Split down',
    icon: 'layout',
  },
  {
    binding: 'pane.stack',
    action: 'stack-pane',
    keys: 'mod+alt+t',
    label: 'Stack this pane as a tab of its neighbour',
    icon: 'versions',
  },
  {
    binding: 'pane.unstack',
    action: 'unstack-pane',
    keys: 'mod+alt+u',
    label: 'Take this tab out into a pane of its own',
    icon: 'grid',
  },
  {
    binding: 'pane.maximise',
    action: 'maximise-pane',
    keys: 'mod+alt+enter',
    label: 'Maximise or restore this pane or window',
    icon: 'expand',
  },
  {
    binding: 'pane.fold',
    action: 'fold-pane',
    keys: 'mod+alt+m',
    label: 'Fold this pane, or minimise this window, into the bar',
    icon: 'minus',
  },
  { binding: 'pane.close', action: 'close-pane', keys: 'mod+alt+w', label: 'Close this tab', icon: 'close' },
  {
    binding: 'pane.grow',
    action: 'grow-pane',
    keys: 'mod+alt+]',
    label: 'Make this pane or window larger',
    icon: 'plus',
  },
  {
    binding: 'pane.shrink',
    action: 'shrink-pane',
    keys: 'mod+alt+[',
    label: 'Make this pane or window smaller',
    icon: 'minus',
  },
  // PX1: lift the pane's corner by key; the back holds that pane's own settings (registry rows).
  {
    binding: 'pane.back',
    action: 'turn-pane-over',
    keys: 'mod+alt+,',
    label: 'Turn this pane over',
    icon: 'cog',
  },
  // WS5a: windows. With a window in focus, the pane keys above act on it: Move (Shift and an arrow) steps it
  // 32 px, Make larger and smaller size it, Fold minimises it, Maximise maximises or restores it, Close closes it.
  {
    binding: 'window.float',
    action: 'float-pane',
    keys: 'mod+alt+f',
    label: 'Float this pane as a window, or tile the window back',
    icon: 'ext',
  },
  {
    binding: 'window.next',
    action: 'next-window',
    keys: 'mod+alt+.',
    label: 'Move to the next window',
    icon: 'arrowRight',
  },
  {
    binding: 'window.prev',
    action: 'previous-window',
    keys: 'mod+alt+/',
    label: 'Move to the previous window',
    icon: 'chevronLeft',
  },
  {
    binding: 'window.restore',
    action: 'restore-window',
    keys: 'mod+alt+r',
    label: 'Bring back the window you minimised last',
    icon: 'undo',
  },
  {
    binding: 'window.snapLeft',
    action: 'snap-window-left',
    keys: 'mod+alt+shift+h',
    label: 'Snap this window left: half, third, two thirds',
    icon: 'panelLeft',
  },
  {
    binding: 'window.snapRight',
    action: 'snap-window-right',
    keys: 'mod+alt+shift+l',
    label: 'Snap this window right: half, third, two thirds',
    icon: 'panelRight',
  },
  {
    binding: 'window.snapUp',
    action: 'snap-window-up',
    keys: 'mod+alt+shift+k',
    label: 'Snap this window up: top half, or a top quarter',
    icon: 'arrowUp',
  },
  {
    binding: 'window.snapDown',
    action: 'snap-window-down',
    keys: 'mod+alt+shift+j',
    label: 'Snap this window down: bottom half, or a bottom quarter',
    icon: 'arrowDown',
  },
];

/** The keymap entries for the tiler's moves. They fire while typing: every one is a Ctrl+Alt chord. */
export const WORKSPACE_KEY_BINDINGS: readonly KeyBinding[] = KEYS.map((k) => ({
  binding: k.binding,
  action: k.action,
  keys: k.keys,
  label: k.label,
  group: 'View',
  inInputs: true,
}));

/** The registry side: kind `space` (a pane has no menu of the registry's yet), reached by key and Keystone. */
export const WORKSPACE_KEY_ACTIONS: readonly Action[] = KEYS.map((k) => ({
  id: k.action,
  label: k.label,
  icon: k.icon,
  kinds: ['space'],
  group: 'organise',
  shortcut: k.keys,
  binding: k.binding,
  risk: 'read',
  undo: 'toast',
  tier: 'free',
}));

const layout = (id: string, label: string, icon: string, extra: Partial<Action> = {}): Action => ({
  id,
  label,
  icon,
  kinds: ['space'],
  group: 'organise',
  risk: 'write',
  undo: 'toast',
  tier: 'free',
  ...extra,
});

/**
 * The layout actions with no key: reached from the pane menu's Layouts and from Keystone, never drawn in an
 * object's menu (they have no object; like the key actions they are in ALL_ACTIONS, not ACTIONS). The Cockpit
 * runs them by id (apps/cockpit/src/workspace/commands.ts).
 */
export const LAYOUT_ACTIONS: readonly Action[] = [
  layout('layout-writing', 'Use the Writing layout', 'note'),
  layout('layout-coding', 'Use the Coding layout', 'terminal'),
  layout('layout-research', 'Use the Research layout', 'sources'),
  layout('save-layout', 'Save this layout', 'bookmark', { undo: 'none' }),
  layout('reset-layout', 'Reset layout', 'undo'),
  layout('export-layout', 'Export this layout as a file', 'download', {
    group: 'share',
    risk: 'read',
    undo: 'none',
  }),
  layout('import-layout', 'Import a layout from a file', 'upload'),
  layout('notebook-keeps-layout', 'Keep this layout for this notebook', 'notebook', { undo: 'toggle' }),
  layout('open-usage-pane', 'Open Usage as a pane', 'value', { group: 'act', risk: 'read' }),
  layout('open-activity-pane', 'Open Activity as a pane', 'pulse', { group: 'act', risk: 'read' }),
  // UX1a: the side space beside the thread. Each opens only when asked.
  layout('open-cited-pane', 'Show the sources of this answer beside the thread', 'sources', {
    group: 'act',
    risk: 'read',
  }),
  layout('open-why-pane', 'Show why beside the thread', 'evidence', { group: 'act', risk: 'read' }),
  layout('open-steps-pane', 'Show the steps of this run beside the thread', 'logs', {
    group: 'act',
    risk: 'read',
  }),
  layout('open-second-thread', 'Open a second thread beside this one', 'thread', {
    group: 'act',
    risk: 'read',
  }),
  layout('close-side-space', 'Close everything beside the thread', 'close'),
  // AB1: the agents board as a pane.
  layout('open-agents-pane', 'Open the agents board as a pane', 'grid', { group: 'act', risk: 'read' }),
  // XP7a: a file of A2UI messages, opened into the thread on screen (it is outside content, drawn as such).
  layout('open-a2ui-file', 'Open an A2UI file', 'upload', { group: 'act', risk: 'write', undo: 'none' }),
  // PL1: the way back for any pane that went away (closed, folded, minimised, the side panel hidden).
  layout('show-hidden-pane', 'Show the pane I hid', 'layout', { group: 'act', risk: 'read' }),
];
