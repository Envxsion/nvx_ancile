/**
 * ------------------------------------------------------------------
 *  Title    |  Where a notice says it is here
 *  Ref      |  design note: calm thread · thread/track.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Let each notice keep its own state, effects and words
 *           |  while the composer's track decides where it is drawn.
 *  How      |  A notice renders <TrackItem id n={...} />: n is its
 *           |  description (tier, rank, label, body) or null when it
 *           |  has nothing to say. Under a TrackProvider the item
 *           |  hands n to the store and draws nothing; the track and
 *           |  the blocker slot read the store. With no provider (a
 *           |  story, a test, another screen) the item draws its body
 *           |  where it stands, which is how every notice looked
 *           |  before the track.
 *  Note     |  The store holds one entry per id and replaces it on
 *           |  every render of its notice; only the track subscribes,
 *           |  so a notice changing never redraws another notice.
 * ------------------------------------------------------------------
 */

import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';
import { arrange, type TrackNotice } from './track';

export interface TrackStore {
  set: (n: TrackNotice) => void;
  remove: (id: string) => void;
  subscribe: (fn: () => void) => () => void;
  snapshot: () => readonly TrackNotice[];
}

export function createTrackStore(): TrackStore {
  const map = new Map<string, TrackNotice>();
  const subs = new Set<() => void>();
  let items: readonly TrackNotice[] = [];
  const emit = () => {
    items = [...map.values()];
    for (const fn of subs) fn();
  };
  return {
    set(n) {
      map.set(n.id, n);
      emit();
    },
    remove(id) {
      if (map.delete(id)) emit();
    },
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    snapshot: () => items,
  };
}

const TrackContext = createContext<TrackStore | null>(null);

/** One store for the thread on screen; its notices and the track read it. */
export function TrackProvider({ store, children }: { store: TrackStore; children: ReactNode }) {
  return <TrackContext.Provider value={store}>{children}</TrackContext.Provider>;
}

/** The store of the nearest provider, or null. */
export const useTrackStore = (): TrackStore | null => useContext(TrackContext);

/** What is registered now, and where each notice goes. */
export function useArranged() {
  const store = useContext(TrackContext);
  const items = useSyncExternalStore(
    store ? store.subscribe : noSubscribe,
    store ? store.snapshot : noItems,
    store ? store.snapshot : noItems,
  );
  return useMemo(() => ({ items, ...arrange(items) }), [items]);
}

const none: readonly TrackNotice[] = [];
const noItems = () => none;
const noSubscribe = () => () => undefined;

/**
 * A notice's seat. `n` is what it has to say, or null for nothing. Inside a provider it is registered; outside,
 * its body is drawn where the notice is mounted.
 */
export function TrackItem({ id, n }: { id: string; n: Omit<TrackNotice, 'id'> | null }) {
  const store = useContext(TrackContext);
  // Every render of the notice says again what it has: the store replaces the entry, never merges.
  useLayoutEffect(() => {
    if (!store) return;
    if (n) store.set({ ...n, id });
    else store.remove(id);
  });
  useLayoutEffect(() => {
    if (!store) return;
    return () => store.remove(id);
  }, [store, id]);
  if (store) return null;
  return n ? n.body : null;
}
