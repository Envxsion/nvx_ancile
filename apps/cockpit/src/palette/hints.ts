/**
 * ------------------------------------------------------------------
 *  Title    |  The keys that work on the selected row
 *  Ref      |  Clarity pass (25 Nov) · design note: clarity pass
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The foot of Ctrl K used to list four hints whatever
 *           |  was selected ("open", "open and stay", "Tab actions",
 *           |  "move"), in tiny caps. Now it lists only what works on
 *           |  the row you are on: Enter always, Shift Enter where
 *           |  staying open means something, Tab where the row has
 *           |  actions, the arrows where there is more than one row,
 *           |  Backspace where a scope can come off.
 *  How      |  Pure: the highlighted row's value ("thread t1 Tide
 *           |  tables") goes through targetOf, the same read the
 *           |  action panel uses, so a hint is never offered for a
 *           |  key that would do nothing.
 *  Note     |  Words are plain and say what happens ("Run", "Use",
 *           |  "Answer"), never "Select".
 * ------------------------------------------------------------------
 */

import { type Target, targetOf } from './actions';

export type HintId = 'open' | 'stay' | 'actions' | 'move' | 'unscope';

export interface Hint {
  id: HintId;
  /** The caps, as drawn: ["⇧", "↵"]. */
  keys: readonly string[];
  /** What happens, in words. */
  label: string;
}

export interface HintCtx {
  /** The highlighted row's value. */
  highlighted: string;
  /** More than one row is drawn, so the arrows have somewhere to go. */
  moves: boolean;
  /** The scope chip's word, when the search is narrowed. */
  scope?: string | undefined;
  /** Nothing is typed. */
  emptyBox: boolean;
}

/** What Enter does to a row of this kind. */
const ENTER: Record<Target['kind'], string> = {
  thread: 'Open',
  notebook: 'Open',
  model: 'Use this model',
  setting: 'Open',
  command: 'Run',
};

/** Where staying open after the key is a real thing to want: opening the next thread, running another command. */
const STAYS = new Set<Target['kind']>(['thread', 'notebook', 'command']);

/** The hints for the selected row, in the order the keys are reached for. */
export function hintsFor(c: HintCtx): Hint[] {
  const target = targetOf(c.highlighted);
  const out: Hint[] = [];
  if (c.highlighted) {
    const word = target
      ? ENTER[target.kind]
      : c.highlighted === 'ask answer'
        ? 'Answer'
        : c.highlighted.startsWith('guide')
          ? 'Read'
          : 'Open';
    out.push({ id: 'open', keys: ['↵'], label: word });
    if (target && STAYS.has(target.kind))
      out.push({ id: 'stay', keys: ['⇧', '↵'], label: `${word} and stay` });
    if (target) out.push({ id: 'actions', keys: ['Tab'], label: 'More actions' });
  }
  if (c.moves) out.push({ id: 'move', keys: ['↑', '↓'], label: 'Move' });
  if (c.scope && c.emptyBox) out.push({ id: 'unscope', keys: ['⌫'], label: `Remove ${c.scope}` });
  return out;
}
