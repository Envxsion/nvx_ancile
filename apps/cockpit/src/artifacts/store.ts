/**
 * ------------------------------------------------------------------
 *  Title    |  Artifacts: the open windows, and their data
 *  Ref      |  docs/artifacts.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The artifact windows that are open (several at once,
 *           |  each docked, floating, a tab, maximised or minimised
 *           |  to a chip), where each kind of artifact was last put,
 *           |  and the thread's artifact list from Core (versions and
 *           |  the network decision).
 *  How      |  openArtifact({ threadId, artifact, messageId }) keeps
 *           |  the artifact as the card parsed it, so a window shows
 *           |  something at once (and in the demo, with no Core). The
 *           |  list from Core replaces it when it arrives. Changes go
 *           |  through the pure functions of winModel.ts; `open` is
 *           |  the focused window's artifact, for the callers that
 *           |  only ask which one is open.
 * ------------------------------------------------------------------
 */

import type { ArtifactNetwork, ParsedArtifact, ThreadArtifact, ThreadArtifacts } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { defaultDock, type Rect, toFractions } from './winGeometry';
import {
  byId,
  close as closeIn,
  EMPTY,
  edgeOf,
  focus as focusIn,
  gather as gatherIn,
  isDock,
  type Model,
  maximise as maximiseIn,
  minimise as minimiseIn,
  openIn,
  pickVersion,
  place as placeIn,
  restore as restoreIn,
  setDock as setDockIn,
  setRect as setRectIn,
  type WindowState,
} from './winModel';
import {
  forgetPlacements as forgetKept,
  loadPlacements,
  type PlacedMode,
  type Placement,
  type Placements,
  savePlacements,
} from './winPlacement';

export interface OpenArtifact {
  threadId: string | null;
  messageId: string | null;
  artifact: ParsedArtifact;
  /** The version chosen in the panel; null is the one the card showed. */
  version: number | null;
}

interface ArtifactsState extends Model {
  /** The focused window's artifact (kept for the places that only ask "which one is open"). */
  open: OpenArtifact | null;
  /** Where each kind of artifact was last put (winPlacement.ts). */
  placements: Placements;
  show: (o: Omit<OpenArtifact, 'version'>) => void;
  /** The version of the focused window, or of the window `id`. */
  pick: (version: number | null, id?: string) => void;
  /** Close the focused window (every window when none is focused). */
  close: () => void;
  closeWindow: (id: string) => void;
  closeAll: () => void;
  focusWindow: (id: string) => void;
  place: (id: string, mode: PlacedMode, room?: Rect) => void;
  maximise: (id: string) => void;
  minimise: (id: string) => void;
  restore: (id: string) => void;
  /** A float moved or resized. `final` is the end of a hold: the placement is remembered then, not on every pixel. */
  setRect: (id: string, rect: Rect, room: Rect, final: boolean) => void;
  setDock: (id: string, px: number, room: Rect, final: boolean) => void;
  /** Every window back in view, in the mode it left, at the default size: the way back from a lost one. */
  gather: () => void;
  /** Forget where every kind was put. */
  forgetPlacements: () => void;
}

/** What the store keeps in step after every change: the focused window's artifact, as `open`. */
const settle = (m: Model): Pick<ArtifactsState, 'windows' | 'focusId' | 'activeTab' | 'open'> => ({
  windows: m.windows,
  focusId: m.focusId,
  activeTab: m.activeTab,
  open: (m.focusId ? byId(m, m.focusId)?.open : null) ?? null,
});

/** The placement a window's current place is, kept for its kind. Maximised and minimised are not places. */
function placementOf(w: WindowState, room: Rect, prev?: Placement): Placement | null {
  if (w.mode === 'max' || w.mode === 'min') return null;
  if (isDock(w.mode)) {
    const edge = edgeOf(w.mode);
    const px = w.dock ?? defaultDock(edge, room);
    const of = edge === 'bottom' ? room.h : room.w;
    return { mode: w.mode, dock: Math.round((px / Math.max(1, of)) * 1000) / 1000 };
  }
  if (w.mode === 'float') {
    const rect = w.rect ? toFractions(w.rect, room) : prev?.rect;
    return { mode: 'float', ...(rect ? { rect } : {}) };
  }
  return { mode: 'tab' };
}

export const useArtifacts = create<ArtifactsState>((set) => {
  /** Apply a change; with a room, the window it ends on is where its kind opens next time. */
  const apply = (f: (m: Model) => Model, room?: Rect) =>
    set((s) => {
      const next = f(s);
      if (next === s) return s;
      const focused = next.focusId ? byId(next, next.focusId) : undefined;
      let placements = s.placements;
      if (focused && room) {
        const p = placementOf(focused, room, s.placements[focused.open.artifact.type]);
        if (p) placements = { ...placements, [focused.open.artifact.type]: p };
      }
      if (placements !== s.placements) savePlacements(placements);
      return { ...settle(next), placements };
    });
  return {
    ...EMPTY,
    open: null,
    placements: loadPlacements(),
    show: (o) => set((s) => settle(openIn(s, { ...o, version: null }, s.placements[o.artifact.type]))),
    pick: (version, id) =>
      set((s) => {
        const target = id ?? s.focusId;
        return target ? settle(pickVersion(s, target, version)) : s;
      }),
    close: () => set((s) => settle(s.focusId ? closeIn(s, s.focusId) : EMPTY)),
    closeWindow: (id) => set((s) => settle(closeIn(s, id))),
    closeAll: () => set(() => settle(EMPTY)),
    focusWindow: (id) => apply((m) => focusIn(m, id)),
    place: (id, mode, room) => apply((m) => placeIn(m, id, mode), room),
    maximise: (id) => apply((m) => maximiseIn(m, id)),
    minimise: (id) => apply((m) => minimiseIn(m, id)),
    restore: (id) => apply((m) => restoreIn(m, id)),
    setRect: (id, rect, room, final) => apply((m) => setRectIn(m, id, rect), final ? room : undefined),
    setDock: (id, px, room, final) => apply((m) => setDockIn(m, id, px), final ? room : undefined),
    gather: () => set((s) => settle(gatherIn(s))),
    forgetPlacements: () => {
      forgetKept();
      set({ placements: {} });
    },
  };
});

export const openArtifact = (o: Omit<OpenArtifact, 'version'>) => useArtifacts.getState().show(o);

export const artifactKeys = {
  thread: (threadId: string) => ['artifacts', threadId] as const,
};

export function useThreadArtifacts(threadId: string | null) {
  return useQuery({
    queryKey: artifactKeys.thread(threadId ?? 'none'),
    enabled: Boolean(threadId),
    staleTime: 15_000,
    retry: false,
    queryFn: () => api.get<ThreadArtifacts>(`/threads/${threadId}/artifacts`),
  });
}

/** The panel's artifact: Core's record when it has one, else the card's own copy as version 1. */
export function artifactRecord(
  o: OpenArtifact,
  list: ThreadArtifacts | undefined,
): ThreadArtifact & { local: boolean } {
  const found = list?.items.find((a) => a.key === o.artifact.key);
  if (found?.versions.length) return { ...found, local: false };
  return {
    key: o.artifact.key,
    type: o.artifact.type,
    title: o.artifact.title,
    allow_network: false,
    network_changed_at: null,
    versions: [
      {
        version: 1,
        message_id: o.messageId ?? 'local',
        created_at: new Date().toISOString(),
        type: o.artifact.type,
        title: o.artifact.title,
        language: o.artifact.language,
        content: o.artifact.content,
      },
    ],
    local: true,
  };
}

export function useSetNetwork(threadId: string | null) {
  return useMutation({
    mutationFn: ({ key, allow }: { key: string; allow: boolean }) =>
      api.put<ArtifactNetwork>(`/threads/${threadId}/artifacts/${encodeURIComponent(key)}/network`, {
        allow,
      }),
    onSuccess: (r) => {
      if (!threadId) return;
      queryClient.setQueryData<ThreadArtifacts>(artifactKeys.thread(threadId), (old) =>
        old
          ? {
              items: old.items.map((a) =>
                a.key === r.key
                  ? { ...a, allow_network: r.allow_network, network_changed_at: r.network_changed_at }
                  : a,
              ),
            }
          : old,
      );
    },
  });
}
