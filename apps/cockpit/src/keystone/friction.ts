/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: friction by choice
 *  Ref      |  K4a · item 4 · DESIGN §13.11
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A command you mark asks for more before it runs: hold
 *           |  Enter for a moment, or type its name. It is on top of
 *           |  the permission gate (which still decides, and may still
 *           |  ask), never instead of it, and a chain honours it step
 *           |  by step.
 *  How      |  The marks live in the workspace preference
 *           |  `keyboard.friction` (command id → hold or type), so they
 *           |  sync and export with the rest of your settings. `askOf`
 *           |  says what a step asks; `heldLongEnough` and `typedName`
 *           |  check the answer, here and not in the screen, so a test
 *           |  can fail them. The panel actions that set a mark are
 *           |  built here too.
 *  Note     |  Friction only ever adds a step. A mark on a command that
 *           |  is gone does nothing and Settings lists it to remove.
 * ------------------------------------------------------------------
 */

import type { KeystoneFriction, KeystoneFrictionMap } from '@nvx/contracts';
import type { PanelAction } from '../palette/actions';
import { fold } from './match';

export const HOLD_MS = 900;

/** The friction chosen for a command, or null. */
export function frictionOf(
  map: Readonly<KeystoneFrictionMap> | undefined,
  id: string,
): KeystoneFriction | null {
  return map?.[id] ?? null;
}

/** The map with this command marked (or the mark taken off). */
export function withFriction(
  map: Readonly<KeystoneFrictionMap> | undefined,
  id: string,
  friction: KeystoneFriction | null,
): KeystoneFrictionMap {
  const next = { ...(map ?? {}) };
  if (friction) next[id] = friction;
  else delete next[id];
  return next;
}

/** Has the key been held for long enough? */
export const heldLongEnough = (heldMs: number): boolean => heldMs >= HOLD_MS;

/** The name a person types to confirm a command: its label, folded (case, accents, punctuation). */
export const nameToType = (label: string): string => fold(label);

/** Did they type the command's name? Case, accents and spacing do not matter. */
export const typedName = (typed: string, label: string): boolean => {
  const want = nameToType(label);
  return want !== '' && fold(typed) === want;
};

/** How a command's friction is said to the person. */
export const FRICTION_WORDS: Record<KeystoneFriction, string> = {
  hold: 'You hold Enter first',
  type: 'You type its name first',
};

/**
 * The choices the action panel (Tab) offers on a command, with the one in force marked. Choosing one writes the
 * preference through `save`, and says so through `say`.
 */
export function frictionActions(
  map: Readonly<KeystoneFrictionMap> | undefined,
  id: string,
  name: string,
  save: (next: KeystoneFrictionMap) => void,
  say: (words: string) => void,
): PanelAction[] {
  const now = frictionOf(map, id);
  const choose = (set: KeystoneFriction | null, words: string) => () => {
    save(withFriction(map, id, set));
    say(words);
  };
  const out: PanelAction[] = [
    {
      id: 'friction-hold',
      label: 'Ask me to hold Enter first',
      icon: 'lock',
      hint: 'On top of the gate',
      current: now === 'hold',
      run: choose('hold', `${name} now asks you to hold Enter.`),
    },
    {
      id: 'friction-type',
      label: 'Ask me to type its name first',
      icon: 'lock',
      hint: 'On top of the gate',
      current: now === 'type',
      run: choose('type', `${name} now asks you to type its name.`),
    },
  ];
  if (now)
    out.push({
      id: 'friction-off',
      label: 'Stop asking for more',
      icon: 'close',
      run: choose(null, `${name} runs as it did.`),
    });
  return out;
}
