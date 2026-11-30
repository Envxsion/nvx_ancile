/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: an action card, read as a preview row
 *  Ref      |  K4a · DI3c · spec DI3 §6.3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  An action surface in the bar IS K4a's preview row: for
 *           |  each thing it offers, what will happen, which rung
 *           |  decides it, what it asks of the person first, and what
 *           |  Undo there is. Pure, so each of those is a test and a
 *           |  story, and so the card can check them again at the
 *           |  press.
 *  How      |  Each action is read as a command step (steps.ts
 *           |  describeStep): the same facts a chain's preview row
 *           |  shows (the registry's risk and Undo, the friction the
 *           |  person marked, the safety floor). A press compares the
 *           |  facts it has now with the ones drawn; a difference
 *           |  means "changed since you saw it", and the card asks
 *           |  again and says what changed.
 *  Note     |  Nothing here runs anything. A card whose action is
 *           |  safety-class is blocked (the registry's own flag), as a
 *           |  chain step is.
 * ------------------------------------------------------------------
 */

import { actionById, type KeystoneFrictionMap } from '@nvx/contracts';
import { describeStep, type StepView } from './steps';
import { undoWords } from './useRun';

export interface CardAction {
  /** The card's own id for the button. */
  id: string;
  label: string;
  /** The registry action it runs. */
  action: string;
}

export interface CardRow {
  id: string;
  /** What the button says (the model's words, drawn as text). */
  label: string;
  /** The registry action's own name: what the button really runs. */
  runs: string;
  /** Who decides it, in the gate's words ("you, when you press Enter"). */
  decidedBy: string;
  /** What Undo there is, in words; always said, even when there is none. */
  undo: string;
  /** Why Keystone will not run it, when it will not. */
  blocked: string | null;
  view: StepView;
}

/** The facts of one action, as the preview row shows them. */
export function cardRow(a: CardAction, friction: Readonly<KeystoneFrictionMap>): CardRow {
  const reg = actionById(a.action);
  const runs = reg?.label ?? a.action;
  const view = describeStep({ kind: 'verb', text: a.label, id: a.action, label: runs }, 0, { friction });
  return {
    id: a.id,
    label: a.label,
    runs,
    decidedBy: view.rungWords,
    undo: undoWords(view.undo) || 'Cannot be undone from here',
    blocked: view.blocked ?? null,
    view,
  };
}

/** What changed between the preview the person saw and the one at the press, in one sentence. */
export function changedWords(saw: CardRow, now: CardRow): string {
  const parts: string[] = [];
  if (saw.decidedBy !== now.decidedBy) parts.push(`it is now decided by ${now.decidedBy}`);
  if (saw.undo !== now.undo) parts.push(now.undo.toLowerCase());
  if (saw.blocked !== now.blocked)
    parts.push(now.blocked ? 'it can no longer be run from here' : 'it can be run now');
  return parts.length
    ? `This changed since you saw it: ${parts.join(', ')}.`
    : 'This changed since you saw it.';
}
