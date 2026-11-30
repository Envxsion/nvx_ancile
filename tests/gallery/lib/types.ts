/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery runner types
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes that pass between the specs (which measure),
 *           |  the reporter (which judges) and the baseline file.
 * ------------------------------------------------------------------
 */

export interface Fault {
  rule: string;
  label: string;
  /** The stable form of the element, as the baseline stores it. */
  target: string;
  message: string;
  hint: string;
  rect: { x: number; y: number; w: number; h: number } | null;
  cell: string;
}

export interface OptOut {
  rule: string;
  reason: string;
  label: string;
  cell: string;
}

/** What one pass measured: one story state, in one variant, in one world and cell set. */
export interface CellResult {
  id: string;
  state: string;
  /** base, reduced-motion, forced-colours, max, min, calm, random:<seed>, touch */
  variant: string;
  data: 'normal' | 'hard' | 'screen';
  world: string;
  /** tile-240, stage-tl, screen */
  cell: string;
  /** The window width this pass ran at. */
  window: number;
  engine: string;
  faults: Fault[];
  optOuts: OptOut[];
  /** Harness trouble: a story that threw, a call nobody declared. Never baselined. */
  harness: string[];
  stats: { elements: number; texts: number; targets: number; tabStops: number };
  shot?: string;
  failShot?: string;
}

export interface BaselineEntry {
  id: string;
  state: string;
  variant: string;
  rule: string;
  target: string;
  /** The row that owns the fix. */
  row: string;
  /** Present when only some engines show it. */
  engines?: string[];
  /** Comes and goes between runs (timing, what is under a banner): kept, but never called stale. */
  flaky?: boolean;
}

export interface Baseline {
  version: 1;
  note: string;
  entries: BaselineEntry[];
}

/** The key two faults share when they are the same fault. */
export const fingerprint = (e: {
  id: string;
  state: string;
  variant: string;
  rule: string;
  target: string;
}) => `${e.id}|${e.state}|${e.variant}|${e.rule}|${e.target}`;
