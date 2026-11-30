/**
 * ------------------------------------------------------------------
 *  Title    |  zustand, with a register of every store
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  Every show starts from clean stores. The Cockpit's
 *           |  state lives in dozens of zustand stores created at
 *           |  module load; this shim remembers each one so the
 *           |  gallery can put them all back to their first state.
 *  How      |  vite.gallery.config.ts sends `import 'zustand'` from
 *           |  the Cockpit's own code (and Pro's) here. The shim
 *           |  re-exports zustand whole, with a `create` that
 *           |  registers what it makes. Libraries keep the real one.
 * ------------------------------------------------------------------
 */

import { create as realCreate } from 'zustand/react';
import type { StoreApi } from 'zustand/vanilla';

export * from 'zustand/react';
export * from 'zustand/vanilla';

type Resettable = Pick<StoreApi<unknown>, 'setState' | 'getInitialState'>;
const stores = new Set<Resettable>();

const track = <S extends Resettable>(store: S): S => {
  stores.add(store);
  return store;
};

export const create = ((init?: unknown) =>
  init
    ? track(realCreate(init as never))
    : (inner: unknown) => track(realCreate(inner as never))) as typeof realCreate;

/** Every registered store back to its state at creation. */
export function resetStores(): void {
  for (const s of stores) s.setState(s.getInitialState(), true);
}
