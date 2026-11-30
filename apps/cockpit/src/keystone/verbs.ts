/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone's one verb list
 *  Ref      |  K2a · K2 row ("commands deduplicated into one verb
 *           |  list") · CX1 action registry · KB1 key actions
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every command Keystone offers, once: the palette's own
 *           |  commands and the registry's actions that have no object
 *           |  (moving about the window, the terminal, and the layout
 *           |  commands the tiler adds), with no two rows that do the
 *           |  same thing.
 *  How      |  Two rows are one when they run the same keymap binding,
 *           |  when one names the other in REGISTRY_TWINS, or when
 *           |  their labels fold to the same words. The palette's row
 *           |  wins (it has the handler the rest of the app uses) and
 *           |  keeps the other's words, so either name finds it. A
 *           |  registry action is run through its keymap binding
 *           |  (keys/dispatch.ts runBinding), or through a handler a
 *           |  feature registered with `registerVerb`, and is shown as
 *           |  not available here when neither exists.
 *  Note     |  Object actions (pin, rename, delete on a thread) stay
 *           |  in the action panel (Tab) on the object; the palette's
 *           |  "this thread" commands are the same handlers and are
 *           |  twinned with them here.
 * ------------------------------------------------------------------
 */

import { type Action, actionById } from '@nvx/contracts';
import { hasBinding, runBinding } from '../keys/dispatch';
import { type IconName, isIconName } from '../ui/Icon';
import { fold } from './match';

/** A command as the palette declares it. */
export interface PaletteVerb {
  id: string;
  label: string;
  icon: IconName;
  binding?: string;
  words?: string;
  run: () => unknown;
  when?: boolean;
  disabled?: string;
  meta?: string;
  destructive?: boolean;
}

export interface Verb extends PaletteVerb {
  /** Every id this row stands for: its own and its twins'. */
  ids: string[];
  /** Where it came from. */
  from: 'palette' | 'registry';
}

/** Palette commands and the registry actions that are the same thing under another id. */
export const REGISTRY_TWINS: Readonly<Record<string, string>> = {
  'terminal-open': 'open-terminal',
  'terminal-new-tab': 'new-terminal-tab',
  pin: 'pin',
  archive: 'archive',
  delete: 'delete',
  export: 'export',
};

const verbHandlers = new Map<string, () => unknown>();

/** A feature that runs a registry action in its own way says so here (the tiler's layout commands). */
export function registerVerb(actionId: string, run: () => unknown): () => void {
  verbHandlers.set(actionId, run);
  return () => {
    if (verbHandlers.get(actionId) === run) verbHandlers.delete(actionId);
  };
}

const bindingOf = (a: Action): string | undefined => (typeof a.binding === 'string' ? a.binding : undefined);

/**
 * Run one registry action from a person's own press (an action card in the bar). True when something here knew
 * how: a feature's own handler, or the keymap binding the action runs through. A safety-class or planned action
 * is never run from here. False says nothing ran, and the card tells the person so.
 */
export function runRegistryAction(id: string): boolean {
  const a = actionById(id);
  if (!a || a.planned || a.safety) return false;
  const own = verbHandlers.get(id);
  if (own) {
    void own();
    return true;
  }
  const binding = bindingOf(a);
  if (binding && hasBinding(binding)) {
    runBinding(binding);
    return true;
  }
  return false;
}

/** The registry actions Keystone may offer as verbs: no object, live (not planned). */
export function registryVerbs(actions: readonly Action[]): Action[] {
  return actions.filter(
    (a) =>
      !a.planned &&
      !a.safety &&
      a.kinds.some((k) => k === 'space' || k === 'tile' || k === 'tab') &&
      a.kinds.every((k) => k === 'space' || k === 'tile' || k === 'tab'),
  );
}

/** A label's key is worked out again for every registry action on every render of the bar: kept by label. */
const labelKeys = new Map<string, string>();
const labelKey = (s: string): string => {
  const hit = labelKeys.get(s);
  if (hit !== undefined) return hit;
  const key = fold(s)
    .replace(/\b(the|a|this)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (labelKeys.size >= 4_000) labelKeys.clear();
  labelKeys.set(s, key);
  return key;
};

/** The one list. `palette` first, in its order; then the registry's verbs that are new. */
export function mergeVerbs(palette: readonly PaletteVerb[], actions: readonly Action[]): Verb[] {
  const out: Verb[] = palette.map((p) => ({ ...p, ids: [p.id], from: 'palette' }));
  const byBinding = new Map<string, Verb>();
  const byLabel = new Map<string, Verb>();
  for (const v of out) {
    if (v.binding) byBinding.set(v.binding, v);
    byLabel.set(labelKey(v.label), v);
  }
  const twinOf = new Map(Object.entries(REGISTRY_TWINS).map(([p, r]) => [r, p]));
  for (const a of registryVerbs(actions)) {
    const binding = bindingOf(a);
    const twin =
      (binding ? byBinding.get(binding) : undefined) ??
      out.find((v) => v.id === twinOf.get(a.id)) ??
      byLabel.get(labelKey(a.label));
    if (twin) {
      if (!twin.ids.includes(a.id)) twin.ids.push(a.id);
      const extra = fold(a.label);
      if (!fold(twin.words ?? '').includes(extra)) twin.words = `${twin.words ?? ''} ${extra}`.trim();
      continue;
    }
    const own = verbHandlers.get(a.id);
    const handled = !!own || (binding ? hasBinding(binding) : false);
    const verb: Verb = {
      id: a.id,
      ids: [a.id],
      from: 'registry',
      label: a.label,
      icon: isIconName(a.icon) ? a.icon : 'command',
      ...(binding ? { binding } : {}),
      words: a.kinds.join(' '),
      ...(a.risk === 'delete' ? { destructive: true } : {}),
      ...(handled ? {} : { disabled: 'Not available here' }),
      run: () => {
        const fn = verbHandlers.get(a.id);
        if (fn) return fn();
        if (binding) return runBinding(binding);
        return undefined;
      },
    };
    out.push(verb);
    if (binding) byBinding.set(binding, verb);
    byLabel.set(labelKey(a.label), verb);
  }
  return out;
}
