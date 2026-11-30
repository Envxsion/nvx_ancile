/**
 * ------------------------------------------------------------------
 *  Title    |  Help progress
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What this person has learned already: tours finished or
 *           |  skipped, checklist steps done, hints seen. So help
 *           |  pulses once, offers each tour once, and gets out of the
 *           |  way when it is no longer needed.
 *  How      |  Zustand persisted to localStorage, mirrored to Core
 *           |  under ui-state "help" a second after the last change
 *           |  (flushHelp sends it now, cancelHelp drops it).
 *           |  `done(step)` is called from the places where the real
 *           |  action happens, never from a "Mark as done" button.
 * ------------------------------------------------------------------
 */

import { HelpProgress } from '@nvx/contracts/prefs';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { api } from '../lib/api';

export type ChecklistStep =
  | 'first-thread'
  | 'switch-model'
  | 'notebook'
  | 'source'
  | 'cite'
  | 'palette'
  | 'branch'
  | 'flow'
  | 'settings';

interface HelpState extends HelpProgress {
  /** The tour running now, and its step. */
  tour: { id: string; step: number } | null;
  done: (step: ChecklistStep) => void;
  seeHint: (id: string) => void;
  startTour: (id: string, at?: number) => void;
  /** H4: leave the tour where it is. Help and the palette offer to carry on (never a pop-up). */
  stopTour: () => void;
  setExperience: (e: HelpProgress['experience']) => void;
  /** H4: an unprompted offer was made now. */
  madeOffer: (at: number) => void;
  stepTour: (delta: number) => void;
  endTour: (outcome: 'done' | 'skipped') => void;
  dismissChecklist: () => void;
  /** Undo a dismissal: the start card on Home comes back (the steps already done stay done). */
  restoreChecklist: () => void;
  resetHelp: () => void;
}

let timer: ReturnType<typeof setTimeout> | undefined;
let waiting: (() => void) | null = null;

function sync(s: HelpProgress) {
  clearTimeout(timer);
  const { tours, checklist, hintsSeen, lastSeenVersion, progress, experience, lastOfferAt } = s;
  const send = () => {
    waiting = null;
    // Through a promise, so a put that throws (or a stand-in that answers nothing) can't escape a timer.
    void Promise.resolve()
      .then(() =>
        api.put('/ui-state/help', {
          value: { tours, checklist, hintsSeen, lastSeenVersion, progress, experience, lastOfferAt },
        }),
      )
      .catch(() => undefined);
  };
  waiting = send;
  timer = setTimeout(send, 1_000);
}

/** Send the waiting change now (the window is closing, or a test is ending). */
export function flushHelp(): void {
  clearTimeout(timer);
  timer = undefined;
  waiting?.();
}

/** Drop the waiting change (a test tearing down: nothing may fire after it). */
export function cancelHelp(): void {
  clearTimeout(timer);
  timer = undefined;
  waiting = null;
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushHelp);

const EMPTY = HelpProgress.parse({});

export const useHelp = create<HelpState>()(
  persist(
    (set, get) => ({
      ...EMPTY,
      tour: null,
      done: (step) => {
        if (get().checklist[step]) return;
        set((s) => ({ checklist: { ...s.checklist, [step]: true } }));
        sync(get());
      },
      seeHint: (id) => {
        if (get().hintsSeen.includes(id)) return;
        set((s) => ({ hintsSeen: [...s.hintsSeen, id].slice(-500) }));
        sync(get());
      },
      startTour: (id, at = 0) => set({ tour: { id, step: at } }),
      stopTour: () => {
        const t = get().tour;
        if (!t) return;
        set((s) => ({ tour: null, progress: { ...s.progress, [t.id]: t.step } }));
        sync(get());
      },
      setExperience: (experience) => {
        set({ experience });
        sync(get());
      },
      madeOffer: (lastOfferAt) => {
        set({ lastOfferAt });
        sync(get());
      },
      stepTour: (delta) =>
        set((s) => (s.tour ? { tour: { ...s.tour, step: Math.max(0, s.tour.step + delta) } } : s)),
      endTour: (outcome) => {
        const t = get().tour;
        if (!t) return;
        set((s) => {
          const { [t.id]: _left, ...progress } = s.progress;
          return { tour: null, progress, tours: { ...s.tours, [t.id]: outcome } };
        });
        sync(get());
      },
      dismissChecklist: () => {
        set((s) => ({ checklist: { ...s.checklist, dismissed: true } }));
        sync(get());
      },
      restoreChecklist: () => {
        if (!get().checklist.dismissed) return;
        set((s) => ({ checklist: { ...s.checklist, dismissed: false } }));
        sync(get());
      },
      resetHelp: () => {
        set({ ...EMPTY, tour: null });
        sync(get());
      },
    }),
    {
      name: 'nvx.ancile.help',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        tours: s.tours,
        checklist: s.checklist,
        hintsSeen: s.hintsSeen,
        lastSeenVersion: s.lastSeenVersion,
        progress: s.progress,
        experience: s.experience,
        lastOfferAt: s.lastOfferAt,
      }),
    },
  ),
);

/** Mark a checklist step from anywhere, outside React. */
export const helpDone = (step: ChecklistStep) => useHelp.getState().done(step);
