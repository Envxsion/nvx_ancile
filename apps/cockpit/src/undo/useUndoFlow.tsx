/**
 * ------------------------------------------------------------------
 *  Title    |  The undo flow: plan, ask only when needed, do, offer Redo
 *  Ref      |  spec LB5 (UI) · lib/undo.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One hook for every undo control (a step, a run card, a
 *           |  message's menu): `start(target)` asks Core for a plan.
 *           |  With nothing to put back it says so; with files changed
 *           |  since or the project's git to move it opens the choice
 *           |  dialog; otherwise it goes ahead and the toast offers
 *           |  Redo.
 *  How      |  The caller renders `dialog` once, anywhere in its own
 *           |  tree (the dialog is portalled).
 * ------------------------------------------------------------------
 */

import type { UndoOutcome } from '@nvx/contracts';
import { type ReactNode, useCallback, useState } from 'react';
import { applyUndo, needsChoice, planUndo, type UndoChoices, type UndoTarget } from '../lib/undo';
import { notify } from '../state/notify';
import { UndoDialog } from './UndoDialog';

export const WHAT: Record<UndoTarget['kind'], string> = {
  run: 'this run',
  step: 'this step',
  after: 'everything after this step',
  message: 'everything since this message',
  redo: 'the undo',
};

export function useUndoFlow(): { start: (t: UndoTarget) => Promise<void>; busy: boolean; dialog: ReactNode } {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<{ target: UndoTarget; plan: UndoOutcome } | null>(null);

  const start = useCallback(async (target: UndoTarget) => {
    setBusy(true);
    try {
      const plan = await planUndo(target);
      if (!plan) return;
      if (plan.state === 'nothing') {
        notify({
          level: 'info',
          title: 'Nothing to put back',
          body: 'Every file is already as it was.',
        });
        return;
      }
      if (needsChoice(plan)) {
        setOpen({ target, plan });
        return;
      }
      await applyUndo(target);
    } finally {
      setBusy(false);
    }
  }, []);

  const dialog = open ? (
    <UndoDialog
      plan={open.plan}
      what={WHAT[open.target.kind]}
      busy={busy}
      onClose={() => setOpen(null)}
      onConfirm={(choices: UndoChoices, refs: boolean) => {
        const target = open.target;
        setBusy(true);
        void applyUndo(target, { choices, refs }).finally(() => {
          setBusy(false);
          setOpen(null);
        });
      }}
    />
  ) : null;

  return { start, busy, dialog };
}
