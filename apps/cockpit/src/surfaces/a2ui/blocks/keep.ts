/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: what a card keeps for the person
 *  Ref      |  roadmap DI1, XP7a (CMP1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A ticked checklist, a toggle, a typed note or a slider
 *           |  is the person's, not the model's. It is kept on the
 *           |  card and saved on this computer, so a reload finds it
 *           |  as it was left. Nothing here is sent anywhere.
 *  How      |  One small store for each card, keyed by the surface's
 *           |  id. Blocks read it with `useKept` (a subscription, so
 *           |  only the block that changed draws again) and write it
 *           |  with `keep.set`. A button that answers back reads all
 *           |  of it with `keep.all()`.
 *  Note     |  localStorage under `nvx.card.<id>`; a store that is not
 *           |  there (a private window, a full disk) keeps the values
 *           |  for the session. Values are capped, and no value is
 *           |  ever logged.
 *           |  TODO(phase-5): keep it in Core beside the surface, so a
 *           |  second window and a new computer see the same ticks.
 * ------------------------------------------------------------------
 */

import { useSyncExternalStore } from 'react';

export interface Keep {
  get(id: string): unknown;
  set(id: string, value: unknown): void;
  all(): Record<string, unknown>;
  subscribe(fn: () => void): () => void;
}

const MAX_BYTES = 64 * 1024;
export const keepKey = (surfaceId: string): string => `nvx.card.${surfaceId}`;

function storage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** A store for one card, read from this computer when it is made. */
export function createKeep(surfaceId: string): Keep {
  let values: Record<string, unknown> = {};
  try {
    const raw = storage()?.getItem(keepKey(surfaceId));
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      values = parsed as Record<string, unknown>;
  } catch {
    values = {};
  }
  const subs = new Set<() => void>();
  return {
    get: (id) => values[id],
    set(id, value) {
      values = { ...values, [id]: value };
      try {
        const text = JSON.stringify(values);
        if (text.length <= MAX_BYTES) storage()?.setItem(keepKey(surfaceId), text);
      } catch {
        /* the values stay for this session */
      }
      for (const fn of subs) fn();
    },
    all: () => values,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

/** One kept value: `initial` until the person changes it. */
export function useKept<T>(keep: Keep, id: string, initial: T): [T, (next: T) => void] {
  const v = useSyncExternalStore(
    keep.subscribe,
    () => keep.get(id),
    () => keep.get(id),
  );
  return [(v === undefined ? initial : v) as T, (next: T) => keep.set(id, next)];
}
