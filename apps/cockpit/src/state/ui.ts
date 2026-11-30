/**
 * ------------------------------------------------------------------
 *  Title    |  UI state
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Layout, overlays and the live status the chrome shows.
 *  How      |  Zustand. Layout state persists to localStorage
 *           |  (per-viewer conveniences); the server copy at
 *           |  /ui-state syncs across devices. TODO(phase-2): sync.
 *           |  Live status starts empty: Core fills it, never the demo
 *           |  fixtures. The side panel's tab starts from the setting.
 *  Note     |  `layers` counts open overlays so single-key bindings
 *           |  pause while a dialog is up. Each overlay owns its Esc.
 * ------------------------------------------------------------------
 */

import { type MarkState, systemIsLight, type ThemeChoice } from '@nvx/aperture';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { live as demoLive } from '../fixtures/demoLive';
import { settingsAt } from '../lib/settingsAt';
import type { LiveState } from '../lib/types';
import { themeWord } from '../light/plan';
import { noteRepairs, repairShell } from './layoutHealth';
import { usePrefs } from './prefs';

export type DrawerTab = 'sources' | 'notes' | 'tree' | 'evidence' | 'task' | 'repo' | 'branches';
/** Nothing known yet: no model chosen, no node, nothing waiting. */
export const EMPTY_LIVE: LiveState = {
  modelId: '',
  context: { ratio: 0, used: 0, window: 0 },
  node: null,
  approvals: 0,
  health: 'ok',
};

/**
 * The titlebar and palette toggle: always the opposite of the theme on
 * screen, and back to "system" when that opposite is what the system shows,
 * so the toggle never does nothing and never strands you off "system".
 */
export function nextTheme(shown: 'dark' | 'light', systemDark: boolean): ThemeChoice {
  const next = shown === 'dark' ? 'light' : 'dark';
  return (next === 'dark') === systemDark ? 'system' : next;
}

/**
 * The toggle's choice as the rows it is a view of (ST1e): the Day theme alone, the Night theme alone, or Day
 * and night following the system, with the times the person had set kept for when they come back.
 */
export function worldPatch(
  word: ThemeChoice,
  schedule: { by: 'system' | 'times' | 'sun'; from: number; to: number },
) {
  if (word === 'light') return { world: 'day' } as const;
  if (word === 'dark') return { world: 'night' } as const;
  return { world: 'schedule', schedule: { ...schedule, by: 'system' } } as const;
}

const isRec = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);

export type PaletteScope = 'all' | 'commands' | 'models' | 'notebooks' | 'help' | 'settings';

interface UiState {
  /** The sidebar is showing. On a narrow window (an overlay) this is the overlay, which starts closed each time. */
  railOpen: boolean;
  /**
   * The choice made on a wide window, set aside while the window is narrow: the narrow overlay opens and closes
   * `railOpen` on every navigation, and that must never overwrite what was chosen for the wide window (it did, and a
   * window that was narrowed once came back with its sidebar gone). Null on a wide window. Never stored itself:
   * what is stored for `railOpen` is this, when it is set.
   */
  railWide: boolean | null;
  drawerOpen: boolean;
  /** The drawer as an overlay sheet (narrow screens): opens only when asked, never remembered. */
  sheetOpen: boolean;
  drawerTab: DrawerTab;
  /** When something asked for a particular tab (a citation, Why, a note), so opening a thread does not undo it. */
  drawerTabAt: number;
  focusedClaim: string | null;
  /** A checked highlight the Evidence tab should scroll to and mark (FC3). */
  focusedCheck: string | null;
  /** The answer the Evidence panel shows; null means the latest checked one. */
  evidenceMessage: string | null;
  /** The thread open last, this session: Settings → Models → Spend and limits shows its context. Never stored. */
  lastThreadId: string | null;

  paletteOpen: boolean;
  paletteScope: PaletteScope;
  /** Text to start the palette with ("Search inside messages" from the rail filter). */
  paletteQuery: string;
  helpOpen: boolean;
  /** The help article to open at, or null for the contents. */
  helpArticle: string | null;
  /** Focus mode: rail and drawer away, the work alone. */
  focusMode: boolean;
  /** The answer whose receipt is open (one at a time), or null. */
  receiptOpen: string | null;
  /** Something asked to see a receipt (W, the Grounding chip): it opens and scrolls into view. */
  receiptScroll: { id: string; at: number } | null;
  /** The receipt's "Show the flow's steps": that answer's Teamwork fold opens. */
  teamworkOpen: { id: string; at: number } | null;
  /** The note the Notes panel has open; null shows the list. */
  noteOpen: string | null;
  /** NK2b: a citation opened the note at a paragraph: the editor selects those words once (notes/focus.ts). */
  noteFocus: { noteId: string; paragraph: number; quote: string; at: number } | null;
  /**
   * The source viewer: which source, the span to show, and (SR2) which version's text, or the Versions
   * tab with the two versions to compare.
   */
  viewer: {
    sourceId: string;
    start?: number;
    end?: number;
    marker?: number;
    version?: number;
    view?: 'versions';
    from?: number;
    to?: number;
  } | null;
  shortcutsOpen: boolean;
  approvalOpen: boolean;
  /** The approval the dialog should show; null means the one for the screen you are on. */
  approvalFocus: string | null;
  centerOpen: boolean;
  /** The quick settings panel (chips/QuickSettings.tsx) is open. */
  quickOpen: boolean;
  layers: number;

  demo: boolean;
  theme: ThemeChoice;
  mark: MarkState;
  live: LiveState;

  toggleRail: () => void;
  toggleDrawer: () => void;
  /** The window crossed the width under which the sidebar is an overlay (shell/AppShell.tsx). */
  setNarrow: (narrow: boolean) => void;
  /** Bring the sidebar (or the side panel) back by name: ends focus mode too, which hides both. */
  showRail: () => void;
  showDrawer: () => void;
  toggleSheet: () => void;
  openDrawer: (tab: DrawerTab) => void;
  /** Open one note in the Notes panel (null: back to the list). */
  openNote: (id: string | null, focus?: { paragraph: number; quote: string }) => void;
  focusClaim: (id: string | null, messageId?: string) => void;
  /** Open the Evidence panel on one answer's fact-check. */
  showEvidence: (messageId: string, checkId?: string) => void;
  openPalette: (scope?: PaletteScope, query?: string) => void;
  setHelp: (open: boolean, article?: string | null) => void;
  toggleFocus: () => void;
  openViewer: (v: UiState['viewer']) => void;
  /** Open or close one answer's receipt where it is (no scrolling). */
  setReceipt: (messageId: string | null) => void;
  /** Open that answer's receipt and bring it into view. */
  showReceipt: (messageId: string) => void;
  showTeamwork: (messageId: string) => void;
  closePalette: () => void;
  setShortcuts: (open: boolean) => void;
  setApproval: (open: boolean, approvalId?: string | null) => void;
  setCenter: (open: boolean) => void;
  setQuick: (open: boolean) => void;
  pushLayer: () => void;
  popLayer: () => void;
  setDemo: (demo: boolean) => void;
  setMark: (mark: MarkState) => void;
  cycleTheme: () => void;
  /** Opening a thread: the side panel goes to the tab chosen in Settings, unless something just asked for one. */
  resetDrawerTab: () => void;
  setModel: (modelId: string) => void;
  setLastThread: (threadId: string) => void;
  /** Open Recently deleted: the list lives in Settings → This computer, so this goes there. */
  showRecentlyDeleted: () => void;
  /** Threads whose "use my plan instead" notice was answered; it shows once per thread (MD3). */
  planNoticeDone: Record<string, true>;
  /** H4: offer kinds turned off in Notifications > Hints and tips (by kind). */
  offersOff: Record<string, true>;
  dismissPlanNotice: (threadId: string) => void;
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      railOpen: true,
      railWide: null,
      drawerOpen: true,
      sheetOpen: false,
      drawerTab: usePrefs.getState().prefs.layout.drawerTab,
      drawerTabAt: 0,
      focusedClaim: null,
      focusedCheck: null,

      paletteOpen: false,
      paletteScope: 'all',
      paletteQuery: '',
      helpOpen: false,
      helpArticle: null,
      focusMode: false,
      viewer: null,
      receiptOpen: null,
      receiptScroll: null,
      teamworkOpen: null,
      noteOpen: null,
      noteFocus: null,
      evidenceMessage: null,
      lastThreadId: null,
      shortcutsOpen: false,
      approvalOpen: false,
      approvalFocus: null,
      centerOpen: false,
      quickOpen: false,
      layers: 0,

      demo: false,
      theme: themeWord(usePrefs.getState().prefs.appearance),
      mark: 'idle',
      live: EMPTY_LIVE,
      planNoticeDone: {},
      offersOff: {},

      // In focus mode the sidebar and the side panel are away whatever their own state says, so a press that asks for
      // either must end focus mode as well, or it does nothing the person can see (the way back that was missing).
      toggleRail: () =>
        set((s) => (s.focusMode ? { focusMode: false, railOpen: true } : { railOpen: !s.railOpen })),
      toggleDrawer: () =>
        set((s) =>
          s.focusMode
            ? { focusMode: false, drawerOpen: true, sheetOpen: true }
            : { drawerOpen: !s.drawerOpen },
        ),
      // Narrow: the overlay starts closed, and the wide choice waits. Wide again: the wide choice comes back.
      setNarrow: (narrow) =>
        set((s) => {
          if (narrow) return s.railWide === null ? { railWide: s.railOpen, railOpen: false } : s;
          return s.railWide === null ? s : { railOpen: s.railWide, railWide: null };
        }),
      showRail: () => set({ focusMode: false, railOpen: true }),
      showDrawer: () => set({ focusMode: false, drawerOpen: true, sheetOpen: true }),
      toggleSheet: () => set((s) => ({ sheetOpen: !s.sheetOpen })),
      openDrawer: (tab) =>
        set({ drawerOpen: true, sheetOpen: true, drawerTab: tab, drawerTabAt: Date.now() }),
      openNote: (id, focus) =>
        set(
          id
            ? {
                noteOpen: id,
                noteFocus: focus ? { noteId: id, ...focus, at: Date.now() } : null,
                drawerOpen: true,
                sheetOpen: true,
                drawerTab: 'notes',
                drawerTabAt: Date.now(),
              }
            : { noteOpen: null, noteFocus: null },
        ),
      focusClaim: (id, messageId) =>
        set((s) =>
          id
            ? {
                focusedClaim: id,
                evidenceMessage: messageId ?? s.evidenceMessage,
                drawerOpen: true,
                sheetOpen: true,
                drawerTab: 'evidence',
                drawerTabAt: Date.now(),
              }
            : { focusedClaim: null },
        ),
      showEvidence: (messageId, checkId) =>
        set({
          evidenceMessage: messageId,
          focusedClaim: null,
          focusedCheck: checkId ?? null,
          drawerOpen: true,
          sheetOpen: true,
          drawerTab: 'evidence',
          drawerTabAt: Date.now(),
        }),
      openPalette: (scope = 'all', query = '') =>
        set({ paletteOpen: true, paletteScope: scope, paletteQuery: query }),
      setHelp: (open, article = null) => set({ helpOpen: open, helpArticle: open ? article : null }),
      toggleFocus: () => set((s) => ({ focusMode: !s.focusMode })),
      setReceipt: (messageId) => set({ receiptOpen: messageId }),
      showReceipt: (messageId) =>
        set({ receiptOpen: messageId, receiptScroll: { id: messageId, at: Date.now() } }),
      showTeamwork: (messageId) => set({ teamworkOpen: { id: messageId, at: Date.now() } }),
      openViewer: (viewer) =>
        set(
          viewer
            ? { viewer, drawerOpen: true, sheetOpen: true, drawerTab: 'sources', drawerTabAt: Date.now() }
            : { viewer: null },
        ),
      closePalette: () => set({ paletteOpen: false }),
      setShortcuts: (open) => set({ shortcutsOpen: open }),
      setApproval: (open, approvalId = null) =>
        set({ approvalOpen: open, approvalFocus: open ? approvalId : null }),
      setCenter: (open) => set({ centerOpen: open }),
      setQuick: (open) => set({ quickOpen: open }),
      pushLayer: () => set((s) => ({ layers: s.layers + 1 })),
      popLayer: () => set((s) => ({ layers: Math.max(0, s.layers - 1) })),
      setDemo: (value) =>
        set((s) =>
          s.demo === value ? s : { demo: value, mark: value && demoLive.approvals > 0 ? 'ask' : s.mark },
        ),
      setMark: (mark) => set({ mark }),
      // The toggle always changes what you see (see nextTheme). It writes the World row, so it is a change in
      // the timeline with Undo, and the world that comes of it is put on screen by the Runtime.
      cycleTheme: () =>
        set(() => {
          const shown = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
          const next = nextTheme(shown, !systemIsLight());
          const prefs = usePrefs.getState();
          prefs.set('appearance', worldPatch(next, prefs.prefs.appearance.schedule), { via: 'titlebar' });
          return { theme: next };
        }),
      resetDrawerTab: () =>
        set((s) =>
          Date.now() - s.drawerTabAt < 1500 ? s : { drawerTab: usePrefs.getState().prefs.layout.drawerTab },
        ),
      setModel: (modelId) => set((s) => ({ live: { ...s.live, modelId } })),
      setLastThread: (threadId) => set({ lastThreadId: threadId }),
      showRecentlyDeleted: () =>
        void import('../router').then(({ router }) => router.navigate(settingsAt('computer', 'trash'))),
      dismissPlanNotice: (threadId) =>
        set((s) => ({ planNoticeDone: { ...s.planNoticeDone, [threadId]: true } })),
    }),
    {
      name: 'nvx.ancile.ui',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        // What the wide window chose, never the narrow overlay's momentary state.
        railOpen: s.railWide ?? s.railOpen,
        drawerOpen: s.drawerOpen,
        focusMode: s.focusMode,
        live: { modelId: s.live.modelId },
        planNoticeDone: s.planNoticeDone,
        offersOff: s.offersOff,
      }),
      // Only these come back. Older copies also held the demo's live status
      // and the last tab; neither is let back in.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<
          Pick<UiState, 'railOpen' | 'drawerOpen' | 'focusMode'> & {
            live: { modelId?: unknown };
            planNoticeDone?: unknown;
            offersOff?: unknown;
          }
        >;
        // What is read back is repaired, never trusted (state/layoutHealth.ts): focus mode ends with the window it
        // was set in, and a state with every panel hidden gets its sidebar back.
        const fixed = repairShell(p, { statusBar: usePrefs.getState().prefs.appearance.statusBar });
        noteRepairs(fixed.repairs);
        return {
          ...current,
          railOpen: fixed.railOpen,
          drawerOpen: fixed.drawerOpen,
          focusMode: fixed.focusMode,
          offersOff: isRec(p.offersOff) ? (p.offersOff as Record<string, true>) : {},
          planNoticeDone:
            p.planNoticeDone && typeof p.planNoticeDone === 'object' && !Array.isArray(p.planNoticeDone)
              ? (p.planNoticeDone as Record<string, true>)
              : {},
          live: {
            ...EMPTY_LIVE,
            modelId: typeof p.live?.modelId === 'string' ? p.live.modelId : '',
          },
        };
      },
    },
  ),
);
