/**
 * Whether the "Connect this browser" screen is up (app/ConnectScreen.tsx). Its own module,
 * with no imports from the app, so lib/api.ts can raise it without an import cycle.
 *
 * `replaced` says why: this browser holds a sign-in of the old kind, which earlier versions
 * made and this one no longer accepts, so the screen explains the one-time reconnect.
 */
import { create } from 'zustand';

export const useConnectGate = create<{ needed: boolean; replaced: boolean; raise(replaced?: boolean): void }>(
  (set) => ({
    needed: false,
    replaced: false,
    raise: (replaced = false) => set((s) => ({ needed: true, replaced: replaced || s.replaced })),
  }),
);
