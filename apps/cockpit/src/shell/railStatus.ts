/**
 * ------------------------------------------------------------------
 *  Title    |  The sidebar as a status board: which state a thread is in
 *  Ref      |  design note: calm chrome · docs/ux.md (The sidebar as a status board) · AB1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One answer to "what needs me?" from the sidebar alone:
 *           |  Needs you, Failed, Working, Ready to review, Done, each
 *           |  sorted by when the thread entered that state. Also the
 *           |  words a row's one quiet line and its trailing stat say.
 *  How      |  Pure. The states come from the agents board's run
 *           |  ledger (fleet/api.ts, GET /fleet/board: the same words
 *           |  and the same `at` the board draws), read per thread, and
 *           |  from the thread's own flags (waiting, live, unread) when
 *           |  the board has no card for it. Needs you outranks all:
 *           |  something waits on a person. After that the newest card
 *           |  of a thread decides, so a thread that failed last week
 *           |  and is working now is Working.
 *  Note     |  Nothing here fetches or draws. A finished worktree run
 *           |  that waits for a merge decision is Ready to review (the
 *           |  board files it under Needs you; the sidebar names it
 *           |  for what the person does next). An open engine session
 *           |  with no turn running is Done: it waits for a message,
 *           |  not for a decision.
 * ------------------------------------------------------------------
 */

import type { FleetBoard, FleetCard, FleetState, WorktreeCard } from '@nvx/contracts';
import type { ThreadSummary } from '../lib/types';

export const RAIL_STATES = ['needs_you', 'failed', 'working', 'review', 'done'] as const;
export type RailState = (typeof RAIL_STATES)[number];

export const RAIL_STATE_TITLE: Record<RailState, string> = {
  needs_you: 'Needs you',
  failed: 'Failed',
  working: 'Working',
  review: 'Ready to review',
  done: 'Done',
};

/** What the board knows of a thread: its newest run's state and when it entered it. */
export interface RunFacts {
  state: FleetState;
  /** When the run entered that state (the board's own `at`). */
  at: string;
  /** The ledger's engine: claude_code, lab, acp:<id>, gateway, local. */
  engine: string;
  /** The branch a finished worktree run waits on. */
  branch: string | null;
  /** The run's id, for the diff stat (an open session has none). */
  runId: string | null;
}

const ASKING: ReadonlySet<FleetState> = new Set(['approval', 'floor', 'question', 'interrupted', 'stalled']);
const WORKING: ReadonlySet<FleetState> = new Set(['working', 'queued', 'waiting_node']);
const FAILED: ReadonlySet<FleetState> = new Set(['failed', 'stopped_by_ancile']);

/** Every card of the board, bursts opened. */
function cardsOf(board: FleetBoard): FleetCard[] {
  const out: FleetCard[] = [];
  for (const col of board.columns)
    for (const item of col.items) {
      if (item.type === 'run') out.push(item.card);
      else out.push(...item.cards);
    }
  return out;
}

const time = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};

/** The board, read per thread: something waiting on you wins, else the newest card. */
export function factsByThread(board: FleetBoard | undefined): Map<string, RunFacts> {
  const out = new Map<string, RunFacts>();
  if (!board) return out;
  for (const c of cardsOf(board)) {
    if (!c.thread_id) continue;
    const next: RunFacts = {
      state: c.state,
      at: c.at,
      engine: c.engine,
      branch: c.need?.kind === 'merge' ? c.need.branch : null,
      runId: c.run_id.startsWith('session:') ? null : c.run_id,
    };
    const had = out.get(c.thread_id);
    if (!had) {
      out.set(c.thread_id, next);
      continue;
    }
    const hadAsks = ASKING.has(had.state);
    const nextAsks = ASKING.has(next.state);
    if ((nextAsks && !hadAsks) || (nextAsks === hadAsks && time(next.at) > time(had.at))) {
      // Keep a branch an older card of this thread named when the newer one has none.
      out.set(c.thread_id, { ...next, branch: next.branch ?? had.branch });
    } else if (!had.branch && next.branch) out.set(c.thread_id, { ...had, branch: next.branch });
  }
  return out;
}

/** An engine's thread: Claude Code, the lab, an ACP agent. A plain chat or a local model is not. */
export function isEngineThread(t: Pick<ThreadSummary, 'engine'>, facts?: Pick<RunFacts, 'engine'>): boolean {
  if (t.engine) return true;
  const e = facts?.engine;
  return !!e && (e === 'claude_code' || e === 'lab' || e.startsWith('acp:'));
}

/** The state a thread is in and when it entered it. `openId` is the thread on screen: it is never unread. */
export function railStateOf(
  t: Pick<ThreadSummary, 'id' | 'updatedAt' | 'live' | 'waiting' | 'unread'>,
  facts: RunFacts | undefined,
  openId?: string,
): { state: RailState; at: string } {
  const at = facts?.at ?? t.updatedAt;
  if (t.waiting) return { state: 'needs_you', at };
  if (facts) {
    if (ASKING.has(facts.state)) return { state: 'needs_you', at };
    if (facts.state === 'merge') return { state: 'review', at };
    if (WORKING.has(facts.state)) return { state: 'working', at };
    if (FAILED.has(facts.state)) return { state: 'failed', at };
  }
  if (t.live) return { state: 'working', at: t.updatedAt };
  if (t.unread && t.id !== openId) return { state: 'review', at: t.updatedAt };
  return {
    state: 'done',
    at: facts?.state === 'done' || facts?.state === 'stopped' ? facts.at : t.updatedAt,
  };
}

export interface StatusGroups {
  needs_you: ThreadSummary[];
  failed: ThreadSummary[];
  working: ThreadSummary[];
  review: ThreadSummary[];
  done: ThreadSummary[];
}

/**
 * Threads into their states, each list newest-entered first. `at` is returned too, so a row can say
 * how long it has been there without asking again.
 */
export function groupByState(
  threads: readonly ThreadSummary[],
  facts: ReadonlyMap<string, RunFacts>,
  openId?: string,
): { groups: StatusGroups; at: Map<string, string> } {
  const groups: StatusGroups = { needs_you: [], failed: [], working: [], review: [], done: [] };
  const at = new Map<string, string>();
  for (const t of threads) {
    const s = railStateOf(t, facts.get(t.id), openId);
    groups[s.state].push(t);
    at.set(t.id, s.at);
  }
  for (const k of RAIL_STATES) groups[k].sort((a, b) => time(at.get(b.id) ?? '') - time(at.get(a.id) ?? ''));
  return { groups, at };
}

/** "now", "5m", "2h", "3d": how long since, in the least room. */
export function since(iso: string, now = Date.now()): string {
  const s = Math.round((now - time(iso)) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

/** "+12 −3", or '' when a run changed nothing or the counts are not known. */
export function diffStat(
  c: Pick<NonNullable<WorktreeCard['changes']>, 'additions' | 'deletions'> | null,
): string {
  if (!c || c.additions === null || c.deletions === null) return '';
  if (c.additions === 0 && c.deletions === 0) return '';
  return `+${c.additions} −${c.deletions}`;
}

/** Which of a row's quiet items are switched on (Settings → Look, or the sidebar's Display menu). */
export interface MetaPrefs {
  project: boolean;
  branch: boolean;
  changes: boolean;
  notebook: boolean;
  time: boolean;
}

export interface RowFacts {
  /** The one quiet line under the title: items joined by a middle dot. Empty: the row is one line. */
  note: string;
  /** What the row's trailing slot holds at rest, until a hover or focus swaps it for More. Empty: nothing. */
  stat: string;
  /** Said in words for a screen reader and the tooltip when the stat is a diff. */
  statTitle: string;
  /** The run whose diff stat the row may ask for (an engine row with Changes on). */
  runId: string | null;
}

/**
 * What a row says besides its title. An engine thread names its project and the branch a finished run
 * waits on, and ends with when it entered its state (or, once known, what it changed). Any other thread
 * names its notebook only where it is listed outside it, and ends with the time as it always did.
 */
export function rowFacts(args: {
  thread: ThreadSummary;
  engine: boolean;
  facts: RunFacts | undefined;
  prefs: MetaPrefs;
  /** The notebook's title, when the row is listed away from its notebook. */
  notebook: string | null;
  /** The time the row ends with, or '' (a plain row shows one only under Today and Yesterday). */
  time: string;
  /** Only the rows of a short list carry a second line: a windowed list has one row height. */
  second: boolean;
}): RowFacts {
  const { thread, engine, facts, prefs, notebook, time: when, second } = args;
  const items: string[] = [];
  if (second) {
    if (engine) {
      if (prefs.project && thread.project) items.push(thread.project);
      if (prefs.branch && facts?.branch) items.push(facts.branch);
    } else if (prefs.notebook && notebook) items.push(notebook);
  }
  return {
    note: items.join(' · '),
    stat: prefs.time ? when : '',
    statTitle: '',
    runId: engine && prefs.changes ? (facts?.runId ?? null) : null,
  };
}
