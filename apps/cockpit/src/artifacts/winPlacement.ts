/**
 * ------------------------------------------------------------------
 *  Title    |  Artifact windows: remembered placement
 *  Ref      |  docs/artifacts.md (Windows)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where each kind of artifact (a web page, a diagram, a
 *           |  document, code) was last put, so the next one of that
 *           |  kind opens there: docked at an edge at the size it was
 *           |  given, floating where it was left, or as a tab.
 *  How      |  A placement is a mode and fractions of the room (never
 *           |  pixels), so it holds on another window size or display.
 *           |  Kept in localStorage under one key. What is read is
 *           |  never trusted: a value of the wrong shape, a mode that
 *           |  does not exist, a rectangle off the room or too small to
 *           |  be a window is dropped, and that kind goes back to its
 *           |  default (docked right).
 *  Note     |  Windows themselves are not kept: the artifact's text
 *           |  belongs to its thread, and a reload shows the thread.
 * ------------------------------------------------------------------
 */

import type { ArtifactType } from '@nvx/contracts';
import { type Fractions, readFractions } from './winGeometry';

export type PlacedMode = 'dock-left' | 'dock-right' | 'dock-bottom' | 'float' | 'tab';
export const PLACED_MODES: readonly PlacedMode[] = ['dock-left', 'dock-right', 'dock-bottom', 'float', 'tab'];

export interface Placement {
  mode: PlacedMode;
  /** A dock's size as a fraction of the room's width (the sides) or height (the bottom). */
  dock?: number;
  /** A floating window's rectangle as fractions of the room. */
  rect?: Fractions;
}
export type Placements = Partial<Record<ArtifactType, Placement>>;

export const PLACEMENT_KEY = 'nvx.ancile.artifact-windows';
export const PLACEMENT_VERSION = 1;
export const KINDS: readonly ArtifactType[] = ['html', 'svg', 'react', 'mermaid', 'markdown', 'code'];

/** What a kind opens as when nothing was chosen. */
export const DEFAULT_MODE: PlacedMode = 'dock-right';

const isMode = (v: unknown): v is PlacedMode => PLACED_MODES.includes(v as PlacedMode);

/** One placement from storage, or null when anything about it is wrong. */
export function readPlacement(v: unknown): Placement | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!isMode(o.mode)) return null;
  const out: Placement = { mode: o.mode };
  if (typeof o.dock === 'number' && Number.isFinite(o.dock) && o.dock >= 0.15 && o.dock <= 0.9)
    out.dock = o.dock;
  const rect = readFractions(o.rect);
  if (rect) out.rect = rect;
  // A floating placement with no rectangle is only a mode: it opens floating at the default place.
  return out;
}

/** Every placement in what storage gave back, the good ones only. */
export function readPlacements(raw: unknown): Placements {
  if (!raw || typeof raw !== 'object') return {};
  const src = (raw as { placements?: unknown }).placements;
  if (!src || typeof src !== 'object') return {};
  const out: Placements = {};
  for (const k of KINDS) {
    const p = readPlacement((src as Record<string, unknown>)[k]);
    if (p) out[k] = p;
  }
  return out;
}

export function loadPlacements(): Placements {
  try {
    const raw = localStorage.getItem(PLACEMENT_KEY);
    return raw ? readPlacements(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

export function savePlacements(p: Placements): void {
  try {
    localStorage.setItem(PLACEMENT_KEY, JSON.stringify({ version: PLACEMENT_VERSION, placements: p }));
  } catch {
    /* blocked or full: the windows simply open at their defaults next time */
  }
}

export function forgetPlacements(): void {
  try {
    localStorage.removeItem(PLACEMENT_KEY);
  } catch {
    /* nothing to forget */
  }
}
