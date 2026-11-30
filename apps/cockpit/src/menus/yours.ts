/**
 * ------------------------------------------------------------------
 *  Title    |  The Yours group: your pinned actions
 *  Ref      |  CX1 §1 item 5 and §4 (spec CX1) · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Which actions to repeat in a menu's Yours group. Pins
 *           |  are Pro's: the Pro module lists them (ProUi.parts.pins)
 *           |  and this checks them against the action registry. A
 *           |  build without Pro, or a licence without the feature,
 *           |  has none, and the menu draws nothing: not an empty
 *           |  group, not a hint.
 *  How      |  `usePinnedIds(kind)` is the ids to show, already
 *           |  validated (contracts/pins.ts). A pin the registry no
 *           |  longer allows is dropped, and the timeline gets one
 *           |  line about it (settings/changeNotes.ts). The menu
 *           |  model keeps only the ids its screen has a handler for,
 *           |  so a pin can never reach an action by a route the
 *           |  object's own menu does not have.
 *  Note     |  A free build never calls a hook here: the choice is
 *           |  made once, when the module loads.
 * ------------------------------------------------------------------
 */

import {
  actionById,
  type ObjectKind,
  type PinDrop,
  pinDropLine,
  type ValidPins,
  validatePins,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { proUiPresent, useProFeature } from '../pro/slot';
import { addChangeNote } from '../settings/changeNotes';

export const PINS_KEY = ['pro', 'pins'] as const;

/** Write the timeline line for each drop, once. */
export function noteDroppedPins(dropped: readonly PinDrop[]): number {
  let n = 0;
  for (const d of dropped) {
    const label = actionById(d.action)?.label;
    if (addChangeNote(`pin:${d.kind}:${d.action}:${d.reason}`, pinDropLine(d, label))) n++;
  }
  return n;
}

/** Check a provider's answer and note what was dropped. The one place a pins document is read. */
export function readPins(doc: unknown): ValidPins {
  const checked = validatePins(doc);
  noteDroppedPins(checked.dropped);
  return checked;
}

const none: readonly string[] = [];

function usePinsFromPro(kind: ObjectKind): readonly string[] {
  const { ui, unlocked } = useProFeature('flow_lab');
  const part = ui?.parts?.pins;
  const usable = unlocked && !!part;
  const q = useQuery({
    queryKey: PINS_KEY,
    enabled: usable,
    staleTime: 30_000,
    queryFn: async () => readPins(await (part as NonNullable<typeof part>).list()),
  });
  return usable ? (q.data?.pins[kind] ?? none) : none;
}

const noPins = (_kind: ObjectKind): readonly string[] => none;

/** The action ids pinned for a kind of object: always empty without Pro. */
export const usePinnedIds: (kind: ObjectKind) => readonly string[] = proUiPresent ? usePinsFromPro : noPins;
