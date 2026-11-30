/**
 * ------------------------------------------------------------------
 *  Title    |  Actions for agent mail
 *  Ref      |  AM1 · packages/contracts/src/actions.ts (the registry, which is at its line limit)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The thread menu's "Waking from other threads…", the one
 *           |  place the person chooses whether a message from another
 *           |  thread may wake this one.
 *  How      |  Plain data, gathered with the other split-out actions
 *           |  (actions-split.ts) and spread at the end of the
 *           |  registry's list. A list of two choices, each checked
 *           |  while it is the current one: wait for the next turn
 *           |  (the default) and may be woken (only in Auto).
 *  Note     |  Changing it is the person's alone (PATCH /threads/:id
 *           |  with mail_wake needs the paired browser): a thread that
 *           |  wakes decides what runs unattended.
 * ------------------------------------------------------------------
 */

export const MAIL_ACTIONS = [
  {
    id: 'mail-wake',
    label: 'Waking from other threads…',
    icon: 'inbox',
    kinds: ['thread'],
    group: 'settings',
    choices: true,
    tier: 'free',
    risk: 'write',
    undo: 'toggle',
  },
] as const;
