/**
 * ------------------------------------------------------------------
 *  Title    |  Actions for handoff packs
 *  Ref      |  CC5 · packages/contracts/src/actions.ts (the registry, which is at its line limit)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The thread menu's "Write a handoff", declared where the
 *           |  registry can read it without growing its own file.
 *  How      |  Plain data, spread at the end of the registry's list
 *           |  (actions.ts). Every field is written out: the registry's
 *           |  `a()` helper only fills the defaults.
 *  Note     |  Opens a dialog; writing a pack is a write of the thread's
 *           |  own data and sends nothing anywhere.
 * ------------------------------------------------------------------
 */

export const HANDOFF_ACTIONS = [
  {
    id: 'write-handoff',
    label: 'Write a handoff',
    icon: 'send',
    kinds: ['thread'],
    group: 'share',
    tier: 'free',
    risk: 'write',
    undo: 'none',
  },
] as const;
