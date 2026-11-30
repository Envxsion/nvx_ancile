/**
 * ------------------------------------------------------------------
 *  Title    |  Which surface calls are being built right now
 *  Ref      |  GEN1 · spec DI3 §9.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the one thing the wireframe needs to know: a
 *           |  surface_emit call has started (and what kind it names,
 *           |  once that is known) and the surface it makes is not on
 *           |  screen yet.
 *  How      |  A tiny store, read with useSyncExternalStore. The
 *           |  thread's step for the call begins an entry while the
 *           |  message is live; the surface block ends it when the
 *           |  surface's place is drawn; a call that failed, was
 *           |  refused or is waiting on a person's decision ends it at
 *           |  once, so nothing flashes and the words stand. An entry
 *           |  that nothing ends goes after a minute, so a lost event
 *           |  cannot leave a wireframe turning.
 *  Note     |  kindFromArgs() reads the call's arguments as an object
 *           |  or as the text so far (a half-written JSON string):
 *           |  only a kind whose closing quote has arrived counts.
 * ------------------------------------------------------------------
 */

import { useSyncExternalStore } from 'react';

export interface Pending {
  callId: string;
  kind: string | null;
  since: number;
}

/** A wireframe nothing has ended gives up after this long. */
export const GIVE_UP_MS = 60_000;

let entries: Pending[] = [];
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of [...listeners]) l();
};

/** The kind a surface_emit call names: from its arguments (an object), or from the text of them so far. */
export function kindFromArgs(args: unknown): string | null {
  if (args && typeof args === 'object') {
    const k = (args as { kind?: unknown }).kind;
    return typeof k === 'string' && /^[a-z0-9_-]{1,24}$/i.test(k) ? k.toLowerCase() : null;
  }
  if (typeof args === 'string') {
    const m = /"kind"\s*:\s*"([a-z0-9_-]{1,24})"/i.exec(args);
    return m ? (m[1] as string).toLowerCase() : null;
  }
  return null;
}

/**
 * Whether a call makes a surface. A call that only asks how a kind is drawn (kind "?", or no spec) makes none, so
 * nothing is built for it. Arguments that are still text (half written) are taken as a call that builds.
 */
export function isBuildCall(args: unknown): boolean {
  if (!args || typeof args !== 'object') return true;
  const a = args as { kind?: unknown; spec?: unknown };
  return a.kind !== '?' && a.spec !== undefined;
}

/** A call has started. Called again with the kind once it is known. */
export function beginBuilding(callId: string, kind: string | null, now = Date.now()): void {
  const at = entries.findIndex((e) => e.callId === callId);
  if (at === -1) entries = [...entries, { callId, kind, since: now }];
  else if (entries[at]?.kind !== kind && kind)
    entries = entries.map((e, i) => (i === at ? { ...e, kind } : e));
  else return;
  emit();
}

/** The call's surface is on screen, or the call is over without one. */
export function endBuilding(callId: string): void {
  if (!entries.some((e) => e.callId === callId)) return;
  entries = entries.filter((e) => e.callId !== callId);
  emit();
}

/** The kind the oldest call being built names (null: none is being built, or its kind is not known yet). */
export const peekBuildingKind = (): string | null => entries[0]?.kind ?? null;

/** The oldest wireframe's place has been drawn: it ends first (surfaces arrive in the order they were asked for). */
export function endOldestBuilding(): void {
  const first = entries[0];
  if (first) endBuilding(first.callId);
}

/** Drop whatever has waited too long. */
export function sweepBuilding(now = Date.now()): void {
  const keep = entries.filter((e) => now - e.since < GIVE_UP_MS);
  if (keep.length !== entries.length) {
    entries = keep;
    emit();
  }
}

export function resetBuilding(): void {
  entries = [];
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = () => entries;

/** Every call being built now. */
export function usePending(): readonly Pending[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** The entry for one call, or none. */
export function usePendingCall(callId: string): Pending | null {
  const all = usePending();
  return all.find((e) => e.callId === callId) ?? null;
}
