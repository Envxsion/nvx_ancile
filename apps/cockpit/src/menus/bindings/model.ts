/**
 * ------------------------------------------------------------------
 *  Title    |  The model's menu
 *  Ref      |  CX1 §2 (Model)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand the menu what a model row in Settings → Models can
 *           |  do: edit it, open its providers, routing and cost,
 *           |  change its tier, turn it off or on, remove one you
 *           |  added.
 *  How      |  A pure function of the row's own handlers (the edit
 *           |  dialog, the tier and on/off calls, the remove dialog
 *           |  with its ten-minute Undo live in models/EditModel.tsx).
 *  Note     |  "Use in this thread" and "Make default" belong to the
 *           |  picker; they are declared in the registry, not drawn.
 * ------------------------------------------------------------------
 */

import type { ModelTier } from '@nvx/contracts';
import { TIER_ORDER, TIER_WORDS } from '../../models/tier';
import type { Bindings, MenuTarget } from '../model';

export interface ModelMenuCtx {
  id: string;
  /** Turned off now. */
  off: boolean;
  /** Always on (an offline model): there is nothing to turn off. */
  offline: boolean;
  custom: boolean;
  tier: ModelTier | null;
  /** Where the tier came from: only an override can be worked out again. */
  tierOverridden: boolean;
  openrouter: boolean;
  /** A tier call is in flight. */
  busy: boolean;
  edit: () => void;
  providers: () => void;
  setTier: (t: ModelTier | null) => void;
  toggle: () => void;
  remove: () => void;
}

export function modelBindings(c: ModelMenuCtx): Bindings {
  return {
    'model-edit': c.edit,
    'model-providers': c.providers,
    'model-tier': {
      run: () => {},
      detail: c.tier ? TIER_WORDS[c.tier] : undefined,
      choices: [
        ...TIER_ORDER.map((t) => ({
          label: TIER_WORDS[t],
          checked: c.tier === t,
          ...(c.busy || c.tier === t
            ? { disabled: c.tier === t ? 'It is the tier now.' : 'Saving the last change.' }
            : {}),
          run: () => c.setTier(t),
        })),
        {
          label: 'Work it out again',
          line: true,
          ...(c.busy || !c.tierOverridden
            ? { disabled: c.tierOverridden ? 'Saving the last change.' : 'It already follows the model.' }
            : {}),
          run: () => c.setTier(null),
        },
      ],
    },
    ...(!c.offline && { 'model-toggle': c.toggle }),
    'model-remove': c.remove,
  } as Bindings;
}

export function modelTarget(c: ModelMenuCtx): MenuTarget {
  return {
    kind: 'model',
    id: c.id,
    facts: [
      ...(c.off ? (['disabled'] as const) : []),
      ...(c.custom ? (['custom'] as const) : []),
      ...(c.tier ? (['tiered'] as const) : []),
      ...(c.openrouter ? (['openrouter'] as const) : []),
    ],
    bindings: modelBindings(c),
  };
}
