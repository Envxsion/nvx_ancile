/**
 * ------------------------------------------------------------------
 *  Title    |  window.__gallery
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  The one door the Playwright runner (tests/gallery) and
 *           |  the gallery's own chrome use: what stories exist, show
 *           |  one, switch the world or the dial profile, read what
 *           |  went wrong.
 *  How      |  list() is the manifest the runner turns into tests.
 *           |  show() resets, renders and settles (harness.tsx). The
 *           |  runner measures and screenshots; nothing here judges.
 * ------------------------------------------------------------------
 */

import { type ContractInfo, contractInfo } from './contracts';
import { ANCHORS, type Anchor, PANE_STORIES, type WorldId } from './dims';
import { applyProfile, applyWorld, diagnostics, type ShowRequest, settle, show } from './harness';
import { allStories } from './registry';
import { isNa, type Step, type Story } from './types';

export interface StateInfo {
  name: string;
  na?: string;
  stage: { fill: boolean; width: number; at: Anchor[] } | null;
  play: Step[];
  breakpoints: number[];
  route: string;
  expect?: { rules?: string[]; optedOut?: boolean };
}

export interface StoryInfo {
  id: string;
  title: string;
  source: string;
  minTile: readonly [number, number];
  maturity: 'draft' | 'finished';
  /** Fidelity variants the story asks for (meta.variants). */
  variants: string[];
  /** The state that is the story's loaded state, for the shift check (meta.loaded or a conventional name). */
  loaded?: string;
  /** Lives in a pane: the neighbours pass draws it between two others (meta.pane). */
  pane: boolean;
  /** The story's design contract (UR3): the widths, worlds and inputs to draw it at, and what it fails to draw. */
  contract?: ContractInfo;
  states: StateInfo[];
}

const LOADED_NAMES = ['loaded', 'ready', 'rest', 'default'];

/** The story's loaded state: the one it names, else the first conventional name it draws. */
function loadedOf(s: Story): { loaded?: string } {
  const drawn = (n: string) => {
    const d = s.states[n];
    return Boolean(d) && !isNa(d as never);
  };
  const named = s.meta?.loaded;
  const found = named ?? LOADED_NAMES.find(drawn);
  return found && drawn(found) && drawn('loading') ? { loaded: found } : {};
}

export function list(): StoryInfo[] {
  return allStories().map((s) => ({
    id: s.id,
    title: s.title,
    source: s.source,
    minTile: s.minTile,
    maturity: s.maturity,
    variants: [...(s.meta?.variants ?? [])],
    pane: Boolean(s.meta?.pane) || (PANE_STORIES as readonly string[]).includes(s.id),
    ...loadedOf(s),
    ...(s.contract ? { contract: contractInfo(s.contract, s) } : {}),
    states: Object.entries(s.states).map(([name, def]): StateInfo => {
      if (isNa(def)) return { name, na: def.na, stage: null, play: [], breakpoints: [], route: '/' };
      const stage = def.stage === true ? {} : def.stage;
      return {
        name,
        stage: stage
          ? { fill: stage.fill ?? false, width: stage.width ?? 320, at: [...(stage.at ?? ANCHORS)] }
          : null,
        play: def.play ?? [],
        breakpoints: def.breakpoints ?? [],
        route: def.route ?? '/',
        ...(def.expect ? { expect: def.expect } : {}),
      };
    }),
  }));
}

export interface GalleryApi {
  list: typeof list;
  show: (req: ShowRequest) => ReturnType<typeof show>;
  setWorld: (w: WorldId) => Promise<void>;
  setProfile: (p: string) => Promise<void>;
  settle: typeof settle;
  diagnostics: typeof diagnostics;
}

export const galleryApi: GalleryApi = {
  list,
  show,
  setWorld: async (w) => {
    // Already in this world (show() put it there and settled): nothing changed, so there is nothing to wait for.
    if (document.documentElement.dataset.world === w) return;
    await applyWorld(w);
    await settle();
  },
  setProfile: async (p) => {
    applyProfile(p);
    await settle();
  },
  settle,
  diagnostics,
};

declare global {
  interface Window {
    __gallery: GalleryApi;
  }
}
