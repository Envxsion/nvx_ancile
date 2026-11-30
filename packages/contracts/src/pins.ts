/**
 * ------------------------------------------------------------------
 *  Title    |  Pins: the "Yours" group of a menu
 *  Ref      |  CX1 §1 item 5 and §4 (spec CX1) · CX1b
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What the Pro module hands the Cockpit so a menu can
 *           |  show your own pinned actions for a kind of object, and
 *           |  the one rule that keeps those pins honest: a pin is an
 *           |  action id, and it must still be an action the registry
 *           |  has, for that kind, that a menu may repeat.
 *  How      |  A PinsDoc maps a kind of object to action ids, in the
 *           |  order the person pinned them. `validatePins` checks
 *           |  every id against the action registry and returns what
 *           |  is kept and what was dropped, each drop with its
 *           |  reason. The Cockpit draws the kept ids as the Yours
 *           |  group and writes `pinDropLine` of each drop to the
 *           |  changes timeline, once. Free has no provider, so
 *           |  nothing renders.
 *  Note     |  Safety-class actions (approvals) and destructive ones
 *           |  are never pinned: the first can't be reordered, the
 *           |  second stays last and separated. Chains and flows are
 *           |  the Pro module's own and are not action ids.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { actionById, isLive, OBJECT_KINDS, type ObjectKind } from './actions';

/** At most this many pins per kind of object; the Yours group is a short list. */
export const PINS_MAX = 6;

/** Per kind of object, the action ids pinned for it. A kind with no pins is absent or empty. */
export const PinsDoc = z.partialRecord(
  z.enum(OBJECT_KINDS),
  z.array(z.string().min(1).max(80)).max(PINS_MAX),
);
export type PinsDoc = z.infer<typeof PinsDoc>;

export type PinDropReason =
  /** The registry no longer has the action. */
  | 'removed'
  /** The action exists but is not for this kind of object. */
  | 'wrong-kind'
  /** The action is declared and not built yet. */
  | 'planned'
  /** An approval: can't be reordered, so it can't be repeated in another group. */
  | 'safety'
  /** Destructive actions stay last and separated. */
  | 'destructive'
  /** The same id twice. */
  | 'duplicate'
  /** More than PINS_MAX. */
  | 'too-many';

export interface PinDrop {
  kind: ObjectKind;
  action: string;
  reason: PinDropReason;
}

export interface ValidPins {
  pins: Partial<Record<ObjectKind, string[]>>;
  dropped: PinDrop[];
}

/** Check a pins document against the registry. Never throws: a document that is not a PinsDoc has no pins. */
export function validatePins(doc: unknown): ValidPins {
  const out: ValidPins = { pins: {}, dropped: [] };
  // Read the document as it is: one list that is too long must not cost the person their other pins.
  const raw: Record<string, unknown> =
    typeof doc === 'object' && doc !== null && !Array.isArray(doc) ? (doc as Record<string, unknown>) : {};
  for (const kind of OBJECT_KINDS) {
    const list = raw[kind];
    if (!Array.isArray(list)) continue;
    const kept: string[] = [];
    for (const id of list) {
      if (typeof id !== 'string') continue;
      const drop = (reason: PinDropReason) => out.dropped.push({ kind, action: id, reason });
      const x = actionById(id);
      if (!x) drop('removed');
      else if (!x.kinds.includes(kind)) drop('wrong-kind');
      else if (!isLive(x)) drop('planned');
      else if (x.safety) drop('safety');
      else if (x.group === 'destructive') drop('destructive');
      else if (kept.includes(id)) drop('duplicate');
      else if (kept.length >= PINS_MAX) drop('too-many');
      else kept.push(id);
    }
    if (kept.length) out.pins[kind] = kept;
  }
  return out;
}

/** The line the changes timeline gets when a pin goes. Plain words, no dashes. */
export function pinDropLine(d: PinDrop, label?: string): string {
  const name = label ?? d.action;
  const where = `your ${d.kind === 'flowNode' ? 'flow node' : d.kind} menu`;
  switch (d.reason) {
    case 'removed':
      return `“${name}” was removed from Ancile, so it left ${where}.`;
    case 'wrong-kind':
      return `“${name}” no longer applies to this kind of object, so it left ${where}.`;
    case 'planned':
      return `“${name}” is not available yet, so it left ${where}.`;
    case 'safety':
    case 'destructive':
      return `“${name}” can't be pinned, so it left ${where}.`;
    case 'duplicate':
      return `“${name}” was pinned twice, so one copy left ${where}.`;
    case 'too-many':
      return `${where} holds ${PINS_MAX} pins, so “${name}” left it.`;
  }
}

/**
 * What the Pro module implements for pins (the Cockpit lends nothing else): `list` answers the person's pins
 * for every kind of object. The Cockpit validates them, so a provider may hand back stale ids safely.
 */
export interface PinProvider {
  list(): Promise<PinsDoc>;
}
