/**
 * ------------------------------------------------------------------
 *  Title    |  The context compiler's one table
 *  Ref      |  M11 · spec M11 · DESIGN.md §6.5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every number the compiler decides with, in one place:
 *           |  how much of a model's window context may take in each
 *           |  mode, how that room is shared between rules, facts,
 *           |  recent work and evidence, how many passages a mode
 *           |  asks for, and how weak a passage may be and still go
 *           |  in. The fixture eval (test/context-compiler/eval) reads
 *           |  this table and nothing else, so tuning a weight means
 *           |  changing a line here and watching the eval.
 *  How      |  `roomOf` is the share of the window, capped. The shares
 *           |  of a mode add up to one; `sectionBudgets` splits a room
 *           |  by them with largest-remainder rounding, so the parts
 *           |  always add up to the room. `chooseMode` is the rule for
 *           |  which row a turn uses.
 *  Note     |  The shares are a first draft, set from the shape of
 *           |  what the packers did before (about 4,000 tokens of
 *           |  memory and 4,000 of passages at a large window) and
 *           |  from rta-smriti-brain's section split (MIT, ideas
 *           |  only, no code taken). TODO(phase-5): tune on recorded
 *           |  turns once receipts have been collected for a while.
 * ------------------------------------------------------------------
 */

import type { ContextMode, ContextModeReason, ContextSection, SliceRole } from '@nvx/contracts';

/** Rules first: the order of authority, and the order of the receipt. */
export const SECTIONS: readonly ContextSection[] = ['rules', 'facts', 'recent', 'evidence'];

export interface ModeRow {
  /** The share of the model's window that context may take. */
  windowShare: number;
  /** ...and never more than this many tokens, however large the window. */
  roomCap: number;
  /** Each section's share of that room. Adds up to one. */
  shares: Record<ContextSection, number>;
  /** Passages a search asks for. null: as configured (config/retrieval.yaml). */
  k: number | null;
  /** A passage scoring below this share of the best one is left out as a low score. */
  floor: number;
}

export const MODES: Record<ContextMode, ModeRow> = {
  // A small window: little room, mostly the person's own rules, one or two passages.
  minimal: {
    windowShare: 0.12,
    roomCap: 2_000,
    shares: { rules: 0.35, facts: 0.25, recent: 0.1, evidence: 0.3 },
    k: 3,
    floor: 0.5,
  },
  // The everyday turn: about what the packers took before (4,000 tokens of memory, 4,000 of passages).
  balanced: {
    windowShare: 0.2,
    roomCap: 8_000,
    shares: { rules: 0.15, facts: 0.25, recent: 0.1, evidence: 0.5 },
    k: null,
    floor: 0.1,
  },
  // A harder question: more room, mostly for evidence, and more passages.
  deep: {
    windowShare: 0.3,
    roomCap: 40_000,
    shares: { rules: 0.08, facts: 0.22, recent: 0.1, evidence: 0.6 },
    k: 16,
    floor: 0.05,
  },
  // Carrying on from another model or engine: where the work stands matters most.
  handoff: {
    windowShare: 0.25,
    roomCap: 24_000,
    shares: { rules: 0.2, facts: 0.2, recent: 0.4, evidence: 0.2 },
    k: 6,
    floor: 0.2,
  },
};

/** A window under this many tokens gets the minimal mode, whatever else the turn is. */
export const SMALL_WINDOW = 24_000;

/**
 * Retrieved notes (lessons and standards) are read in a second pass; they may use this share of the
 * facts room, and the notes read first the rest.
 */
export const RANKED_SHARE_OF_FACTS = 0.3;

/** The most passages the compiler considers at once (a search is never asked for more). */
export const MAX_PASSAGES = 40;

/** Tokens context may take in this mode in a window of this size. */
export function roomOf(mode: ContextMode, window: number): number {
  const row = MODES[mode];
  return Math.max(0, Math.min(Math.floor(window * row.windowShare), row.roomCap));
}

/** A room shared by the mode's shares, whole tokens, adding up to the room (largest remainder). */
export function sectionBudgets(mode: ContextMode, room: number): Record<ContextSection, number> {
  const row = MODES[mode];
  const whole = Math.max(0, Math.floor(room));
  const exact = SECTIONS.map((s) => ({ s, x: whole * row.shares[s] }));
  const out = Object.fromEntries(exact.map((e) => [e.s, Math.floor(e.x)])) as Record<ContextSection, number>;
  let left = whole - SECTIONS.reduce((n, s) => n + out[s], 0);
  // The sections with the biggest remainder get the spare tokens; ties go to the more authoritative one.
  const order = [...exact].sort((a, b) => b.x - Math.floor(b.x) - (a.x - Math.floor(a.x)));
  for (const e of order) {
    if (left <= 0) break;
    out[e.s] += 1;
    left -= 1;
  }
  return out;
}

/**
 * RX1: what a model is for in a run scales its room. The model that writes the answer has all of it; one that
 * checks the answer needs the evidence but less of it; one that only routes needs the best item or two.
 */
export const ROLE_ROOM: Record<SliceRole, number> = { answer: 1, check: 0.6, route: 0.25 };

/** RX1: a model that costs more per million input tokens gets a smaller tail (the first step it is over, top down). */
export const COST_STEPS: readonly { over: number; factor: number }[] = [
  { over: 15, factor: 0.6 },
  { over: 5, factor: 0.8 },
];

/** RX1: the share of the recent-work room that related conversations may use (the rest is this thread's and task's notes). */
export const TAIL_SHARE_OF_RECENT = 0.5;

/** RX1: the room one model's slice of the fused list may take: the mode's room, by the model's role and by its price. */
export function sliceRoom(mode: ContextMode, window: number, role: SliceRole, inputPerMtok: number): number {
  const cost = COST_STEPS.find((s) => inputPerMtok > s.over)?.factor ?? 1;
  return Math.floor(roomOf(mode, window) * ROLE_ROOM[role] * cost);
}

/** Which row a turn uses: a small window first, then a handover, then the deep chat job. */
export function chooseMode(a: { taskClass: string; handoff: boolean; window: number }): {
  mode: ContextMode;
  reason: ContextModeReason;
} {
  if (a.window < SMALL_WINDOW) return { mode: 'minimal', reason: 'small_window' };
  if (a.handoff) return { mode: 'handoff', reason: 'handoff' };
  if (a.taskClass === 'chat.deep' || a.taskClass.startsWith('chat.deep.'))
    return { mode: 'deep', reason: 'deep_job' };
  return { mode: 'balanced', reason: 'default' };
}

/**
 * The mode for what is frozen at the start of a request (the pinned memory) when the turn is the deep job:
 * it follows the window only, so asking one hard question does not rewrite the cached start of the thread,
 * and back again on the next. (A handover is not held to this: it starts a new epoch on the new model.)
 */
export function stableMode(window: number): ContextMode {
  return window < SMALL_WINDOW ? 'minimal' : 'balanced';
}
