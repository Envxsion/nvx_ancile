/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board
 *  Ref      |  ROADMAP.md AB1 · DESIGN.md §13.25 · spec AB1
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One list of what the agents are doing across every
 *           |  notebook: Needs you, Working, Ended and Idle. A card is a
 *           |  run (or a burst of runs that came from one request); the
 *           |  board holds ids, words from a closed list and the titles
 *           |  Core already shows, never a prompt or an answer.
 *  How      |  GET /fleet/board builds the four columns from the run
 *           |  ledger (RL1) and from what waits for a person: approvals,
 *           |  questions that wait (DI3a), finished worktree runs that
 *           |  wait for a merge decision (RP2a, RP2c) and runs the
 *           |  watchdog or a restart stopped. POST /fleet/dismiss clears
 *           |  Done for the viewer alone. The status bar's roster of the
 *           |  plans you use is `rosterOf`, over the plan cards.
 *  Note     |  Only Needs you is tinted, and it has its own shape. A run
 *           |  Ancile lost or the watchdog killed is Stopped by Ancile,
 *           |  in Ended; Interrupted is only the run you can retry. A
 *           |  notification built from a card never carries a word from
 *           |  a private notebook (`noticeFor`).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { LedgerEngine, LedgerKind } from './runs';

/**
 * The id of the third column stays `done`; the screens call it Ended, because failed, stopped and cut-off runs
 * are in it too. A run that succeeded still reads Done on its own card.
 */
export const FLEET_COLUMNS = ['needs_you', 'working', 'done', 'idle'] as const;
export const FleetColumnId = z.enum(FLEET_COLUMNS);
export type FleetColumnId = z.infer<typeof FleetColumnId>;

/**
 * What a card says. Needs you: approval (the gate asks), floor (a rule that no grant can lift asks), question (a
 * surface that waits), merge (a finished worktree run waits for review, merge, keep or discard), interrupted (the
 * run stopped and waits for a person to retry or stop) and stalled (the watchdog saw no progress).
 * Working: working. Idle: queued, waiting for a machine to wake, or open_session (an engine session that is open
 * with no turn running, waiting for the person's next message: one card per session, not per run; its `run_id` is
 * `session:<thread id>`). Ended: done, failed, stopped (by the person),
 * or stopped_by_ancile (a run Ancile lost in a restart, or the watchdog killed: it is over and cannot be resumed).
 * "Interrupted" is only the run that waits in Needs you for Retry or Stop; a run that ended is never called that.
 */
export const FLEET_STATES = [
  'approval',
  'floor',
  'question',
  'merge',
  'interrupted',
  'stalled',
  'working',
  'queued',
  'waiting_node',
  'open_session',
  'done',
  'failed',
  'stopped',
  'stopped_by_ancile',
] as const;
export const FleetState = z.enum(FLEET_STATES);
export type FleetState = z.infer<typeof FleetState>;

/** The column each state belongs to. */
export const COLUMN_OF_STATE: Record<FleetState, FleetColumnId> = {
  approval: 'needs_you',
  floor: 'needs_you',
  question: 'needs_you',
  merge: 'needs_you',
  interrupted: 'needs_you',
  stalled: 'needs_you',
  working: 'working',
  queued: 'idle',
  waiting_node: 'idle',
  open_session: 'idle',
  done: 'done',
  failed: 'done',
  stopped: 'done',
  stopped_by_ancile: 'done',
};

/** The words on a card's state line. */
export const FLEET_STATE_WORDS: Record<FleetState, string> = {
  approval: 'Needs your go-ahead',
  floor: 'Paused by a rule',
  question: 'Asks you a question',
  merge: 'Ready to review and merge',
  interrupted: 'Interrupted',
  stalled: 'Stalled',
  working: 'Working',
  queued: 'Waiting its turn',
  waiting_node: 'Waiting for a machine',
  open_session: 'Waiting for your message',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  stopped_by_ancile: 'Stopped by Ancile',
};

/** What a card that needs you waits for. The first of each kind is shown; `more` counts the others of that run. */
export const FleetNeed = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('approval'),
    approval_id: z.string(),
    tier: z.enum(['gated', 'critical']),
    tool: z.string(),
    action: z.string(),
    resource: z.string().max(400),
    /** The rule that asked, when a rule (not the tool's own tier) did. */
    why: z.object({ rule: z.string(), text: z.string() }).nullable(),
    expires_at: z.string().nullable(),
    more: z.number().int().nonnegative(),
  }),
  z.object({
    kind: z.literal('question'),
    surface_id: z.string(),
    /** The question as the model wrote it (already checked by Core's surface checker). */
    ask: z.string().max(400),
    deadline: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('merge'),
    worktree_id: z.string(),
    branch: z.string().nullable(),
    /** The run was stopped before it finished; its partial work is kept. */
    interrupted: z.boolean(),
  }),
  z.object({ kind: z.literal('interrupted'), effects_total: z.number().int().nonnegative().nullable() }),
  z.object({ kind: z.literal('stalled') }),
]);
export type FleetNeed = z.infer<typeof FleetNeed>;

/** The `run_id` of a card for an open engine session: `session:<thread id>`. It is not a run. */
export const FLEET_SESSION_PREFIX = 'session:';

export const FleetCard = z.object({
  /** A run's id; for an open engine session (state `open_session`) it is `session:<thread id>`. */
  run_id: z.string(),
  kind: LedgerKind,
  engine: LedgerEngine,
  models: z.array(z.string()),
  column: FleetColumnId,
  state: FleetState,
  /** The thread's title; null for a run with no thread (a flow try, an automation firing). */
  title: z.string().nullable(),
  notebook_id: z.string().nullable(),
  notebook_name: z.string().nullable(),
  /** Its notebook is in Recently deleted: the run is shown as that, and opens nothing. */
  notebook_gone: z.boolean(),
  thread_id: z.string().nullable(),
  /** In a private notebook: drawn with its lock, and no notification names it. */
  private: z.boolean(),
  /** An extension ran it (XP6), by its id. */
  extension_id: z.string().nullable(),
  /** When it entered this state: the end for a finished run, else when it started or was queued. */
  at: z.string(),
  active_ms: z.number().int().nonnegative().nullable(),
  /** Runs that came from one request share this key (the parent run, else the request's trace). */
  burst: z.string().nullable(),
  need: FleetNeed.nullable(),
});
export type FleetCard = z.infer<typeof FleetCard>;

/** Several runs from one request, folded into one card that opens to each. Never folds a card that needs you. */
export const FleetBurst = z.object({
  type: z.literal('burst'),
  key: z.string(),
  state: FleetState,
  /** "3 agents working". */
  label: z.string(),
  count: z.number().int().positive(),
  at: z.string(),
  private: z.boolean(),
  /** At most BURST_SHOWN of them, newest first; `count` is the true number. */
  cards: z.array(FleetCard),
});
export type FleetBurst = z.infer<typeof FleetBurst>;

export const FleetItem = z.discriminatedUnion('type', [
  z.object({ type: z.literal('run'), card: FleetCard }),
  FleetBurst,
]);
export type FleetItem = z.infer<typeof FleetItem>;

export const FleetColumn = z.object({
  id: FleetColumnId,
  /** Runs in this column after the filters (a burst counts each of its runs). */
  total: z.number().int().nonnegative(),
  /** Items, newest first; a column longer than the limit is cut and says `more`. */
  items: z.array(FleetItem),
  more: z.boolean(),
});
export type FleetColumn = z.infer<typeof FleetColumn>;

export const FleetFacet = z.object({ id: z.string(), name: z.string(), count: z.number().int() });

export const FleetBoard = z.object({
  columns: z.array(FleetColumn).length(4),
  /** What the filters can be set to, counted over the whole board before the filters. */
  facets: z.object({
    notebooks: z.array(FleetFacet),
    engines: z.array(FleetFacet),
    models: z.array(FleetFacet),
    kinds: z.array(FleetFacet),
  }),
  generated_at: z.string(),
  /** Done is shown for this many days. */
  done_days: z.number().int().positive(),
  /** More runs matched than Core read; the board shows the newest. */
  capped: z.boolean(),
});
export type FleetBoard = z.infer<typeof FleetBoard>;

/** The most cards a burst carries to the screen. */
export const BURST_SHOWN = 50;
/** The most items a column carries by default, and at most. */
export const FLEET_COLUMN_LIMIT = 60;
export const FLEET_COLUMN_LIMIT_MAX = 200;
/** Done is kept this many days on the board by default, and at most. */
export const FLEET_DONE_DAYS = 3;
export const FLEET_DONE_DAYS_MAX = 14;

export const FleetQuery = z.object({
  /** Words to find: a title, a notebook, a model, an engine, what an approval asks for. */
  q: z.string().trim().max(120).optional(),
  notebook: z.string().max(80).optional(),
  engine: z.string().max(80).optional(),
  model: z.string().max(200).optional(),
  kind: LedgerKind.optional(),
  limit: z.coerce.number().int().min(1).max(FLEET_COLUMN_LIMIT_MAX).default(FLEET_COLUMN_LIMIT),
  days: z.coerce.number().int().min(1).max(FLEET_DONE_DAYS_MAX).default(FLEET_DONE_DAYS),
});
export type FleetQuery = z.infer<typeof FleetQuery>;

/** POST /fleet/dismiss and /fleet/restore: Done for you alone. Needs you and Working cannot be dismissed. */
export const FleetDismiss = z.object({ run_ids: z.array(z.string().max(80)).min(1).max(500) }).strict();
export type FleetDismiss = z.infer<typeof FleetDismiss>;

export const FleetDismissResult = z.object({
  dismissed: z.array(z.string()),
  /** Not dismissed: still working, or still waiting for you. */
  kept: z.array(z.string()),
});
export type FleetDismissResult = z.infer<typeof FleetDismissResult>;

/* ---- words ---------------------------------------------------------------------- */

/** "3 agents working", "2 agents done", "4 agents waiting their turn". */
export function burstLabel(count: number, state: FleetState): string {
  const who = count === 1 ? '1 agent' : `${count} agents`;
  const what: Record<FleetState, string> = {
    approval: 'need your go-ahead',
    floor: 'paused by a rule',
    question: 'ask you a question',
    merge: 'ready to review',
    interrupted: 'interrupted',
    stalled: 'stalled',
    working: 'working',
    queued: 'waiting their turn',
    waiting_node: 'waiting for a machine',
    open_session: 'waiting for your message',
    done: 'done',
    failed: 'failed',
    stopped: 'stopped',
    stopped_by_ancile: 'stopped by Ancile',
  };
  return `${who} ${what[state]}`;
}

/** What the OS is told in place of a private notebook's notice (IB1 §7: the OS may mirror what it shows). */
export const FLEET_PRIVATE_NOTICE = 'A run in a private notebook needs you';

/**
 * The words of a desktop notification for a card that needs you. A card in a private notebook says only that a run
 * needs you: no title, no notebook name, no tool, no question, no path.
 */
export function noticeFor(card: Pick<FleetCard, 'state' | 'title' | 'notebook_name' | 'private' | 'need'>): {
  title: string;
  body: string | null;
} {
  if (card.private) return { title: FLEET_PRIVATE_NOTICE, body: null };
  const title: Partial<Record<FleetState, string>> = {
    approval: 'A request needs your go-ahead',
    floor: 'A rule paused a run and needs your decision',
    question: 'An agent has a question for you',
    merge: 'A run is ready to review and merge',
    interrupted: 'A run was interrupted',
    stalled: 'A run has stalled',
  };
  const what =
    card.need?.kind === 'question'
      ? card.need.ask
      : card.need?.kind === 'approval'
        ? `${card.need.tool}: ${card.need.resource}`
        : (card.title ?? card.notebook_name);
  return {
    title: title[card.state] ?? FLEET_PRIVATE_NOTICE,
    body: what ? (what.length > 140 ? `${what.slice(0, 139)}…` : what) : null,
  };
}

/* ---- the usage roster -------------------------------------------------------------- */

/** One plan on the status bar's roster: what is left of its tightest window. */
export const RosterPlan = z.object({
  id: z.string(),
  name: z.string(),
  /** 0 to 1: how much of its tightest window is used; null when the maker has not reported one. */
  used: z.number().min(0).nullable(),
  /** "session", "week", "day", "month": the window the figure is for, when known. */
  window: z.string().nullable(),
  resets_at: z.string().nullable(),
  state: z.enum(['ok', 'approaching', 'exhausted', 'waiting']),
  /** NVX Ancile's own count, or use outside it that it cannot see: the room left may be lower. */
  may_be_lower: z.boolean(),
});
export type RosterPlan = z.infer<typeof RosterPlan>;

/** The plan card fields the roster reads (a subset of PlanCard, so a test builds one without a whole card). */
export interface RosterCard {
  plan: { id: string; short: string };
  state: string;
  quotas: ReadonlyArray<{
    window: string;
    used: number | null;
    resets_at: string | null;
    stale: boolean;
    may_be_lower: boolean;
  }>;
}

const WINDOW_WORDS: Record<string, string> = {
  session: 'session',
  week: 'week',
  week_model: 'week',
  day: 'day',
  month: 'month',
  cycle: 'cycle',
};

/**
 * The plans you use, tightest first, from the plan cards: those connected, approaching, exhausted or waiting for
 * their next report. A plan that is signed out, not allowed, needs its tool or is still connecting is not a plan you
 * use now, so it is not on the roster (Settings still lists it). A stale reading counts as "waiting".
 */
export function rosterOf(cards: readonly RosterCard[]): RosterPlan[] {
  const out: RosterPlan[] = [];
  for (const c of cards) {
    if (!['connected', 'approaching', 'exhausted', 'waiting'].includes(c.state)) continue;
    const live = c.quotas.filter((q) => q.used !== null && !q.stale);
    const tight = live.reduce<(typeof live)[number] | null>(
      (a, q) => (a === null || (q.used ?? 0) > (a.used ?? 0) ? q : a),
      null,
    );
    const stale = c.quotas.some((q) => q.stale) && !tight;
    out.push({
      id: c.plan.id,
      name: c.plan.short,
      used: tight?.used ?? null,
      window: tight ? (WINDOW_WORDS[tight.window] ?? tight.window) : null,
      resets_at: tight?.resets_at ?? null,
      state:
        c.state === 'exhausted' || (tight?.used ?? 0) >= 1
          ? 'exhausted'
          : c.state === 'approaching' || (tight?.used ?? 0) >= 0.8
            ? 'approaching'
            : c.state === 'waiting' || stale
              ? 'waiting'
              : 'ok',
      may_be_lower: tight?.may_be_lower ?? c.quotas.some((q) => q.may_be_lower),
    });
  }
  return out.sort((a, b) => (b.used ?? -1) - (a.used ?? -1) || a.name.localeCompare(b.name));
}

/** "62% left, resets 5:30 pm" is drawn by the screen; this is only the share left, rounded, never below zero. */
export const roomLeft = (used: number | null): number | null =>
  used === null ? null : Math.max(0, Math.round((1 - used) * 100));
