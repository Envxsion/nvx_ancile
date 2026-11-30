/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: building the four columns
 *  Ref      |  roadmap AB1 · packages/contracts/src/fleet.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn the run ledger and what waits for a person into
 *           |  Needs you, Working, Done and Idle: which column a run is
 *           |  in, what it says, what it waits for, which runs fold
 *           |  into one card, and what a search or a filter keeps.
 *  How      |  Plain code over `BoardInput`; nothing here reads a
 *           |  database or the clock. A run waiting on a person is in
 *           |  Needs you, found from the approvals, the questions and
 *           |  the worktree decisions that wait, never from its status
 *           |  alone. A run Ancile lost (it vanished in a restart) or
 *           |  the watchdog killed is Stopped by Ancile, in Ended;
 *           |  Interrupted is only the run that waits for Retry or
 *           |  Stop, in Needs you. A burst folds the runs of one
 *           |  request (a parent run, else a request's trace) that are
 *           |  in different threads and in the same state, and never
 *           |  a card that needs you.
 *  Note     |  Needs you is ordered by who has waited longest; the
 *           |  other columns by newest first. A plain finished answer
 *           |  (no tool use, nothing asked) is not agent work and is
 *           |  left off once it is over.
 * ------------------------------------------------------------------
 */

import {
  type Approval,
  BURST_SHOWN,
  burstLabel,
  FLEET_SESSION_PREFIX,
  FLEET_STATE_WORDS,
  type FleetBoard,
  type FleetBurst,
  type FleetCard,
  type FleetColumn,
  type FleetColumnId,
  type FleetItem,
  type FleetNeed,
  type FleetQuery,
  type FleetState,
} from '@nvx/contracts';
import { VANISHED_CODE } from '../runs/ledger';
import type { FleetRunRow, FleetSessionRow, PendingMerge, WaitingQuestion } from './types';

const DAY_MS = 86_400_000;
const ENDED: ReadonlySet<string> = new Set(['succeeded', 'failed', 'cancelled']);
/** Rows that are not a run an agent did: a person's compute action, Core's own checks. */
const NOT_AGENT_WORK: ReadonlySet<string> = new Set(['compute', 'diagnostic']);

export interface BoardInput {
  runs: readonly FleetRunRow[];
  capped: boolean;
  approvals: readonly Approval[];
  questions: readonly WaitingQuestion[];
  merges: readonly PendingMerge[];
  /** Engine sessions that are open with no turn running (fleet/sessions.ts). */
  sessions: readonly FleetSessionRow[];
  /** Runs this viewer dismissed from Ended. */
  dismissed: ReadonlySet<string>;
  now: number;
}

/** What waits on each run, indexed once. */
interface Needs {
  approvals: Map<string, Approval[]>;
  questions: Map<string, WaitingQuestion>;
  merges: Map<string, PendingMerge>;
}

export function needsOf(i: Pick<BoardInput, 'approvals' | 'questions' | 'merges'>): Needs {
  const approvals = new Map<string, Approval[]>();
  for (const a of [...i.approvals].sort((x, y) => x.created_at.localeCompare(y.created_at)))
    approvals.set(a.run_id, [...(approvals.get(a.run_id) ?? []), a]);
  const questions = new Map<string, WaitingQuestion>();
  for (const q of i.questions) if (q.run_id && !questions.has(q.run_id)) questions.set(q.run_id, q);
  const merges = new Map<string, PendingMerge>();
  for (const m of i.merges) merges.set(m.run_id, m);
  return { approvals, questions, merges };
}

/** Is this run something an agent did, as the board counts it? */
function isAgentWork(r: FleetRunRow): boolean {
  const row = r.row;
  if (NOT_AGENT_WORK.has(row.kind)) return false;
  if (row.kind !== 'chat_turn' || !ENDED.has(row.status)) return true;
  // A plain answer that finished, or that you stopped yourself, is not agent work.
  if (row.status === 'cancelled' && row.stopped_by === 'person') return false;
  return (row.tool_calls ?? 0) > 0 || (row.approvals ?? 0) > 0 || row.status !== 'succeeded';
}

interface Placed {
  state: FleetState;
  column: FleetColumnId;
  need: FleetNeed | null;
  /** When it entered this state, for the order of the column. */
  since: string;
}

function place(r: FleetRunRow, needs: Needs): Placed {
  const row = r.row;
  const entered = row.ended_at ?? row.started_at ?? row.queued_at;
  const asks = needs.approvals.get(row.run_id) ?? [];
  const first = asks[0];
  const question = needs.questions.get(row.run_id);
  const merge = needs.merges.get(row.run_id);

  if (row.status === 'waiting_approval') {
    if (first) {
      const floor = first.why?.rule.startsWith('floor.') === true;
      return {
        state: floor ? 'floor' : 'approval',
        column: 'needs_you',
        since: first.created_at,
        need: {
          kind: 'approval',
          approval_id: first.id,
          tier: first.tier,
          tool: first.tool,
          action: first.action,
          resource: first.resource.slice(0, 400),
          why: first.why ? { rule: first.why.rule, text: first.why.text } : null,
          expires_at: first.expires_at,
          more: asks.length - 1,
        },
      };
    }
    if (question)
      return {
        state: 'question',
        column: 'needs_you',
        since: entered,
        need: { kind: 'question', surface_id: question.id, ask: question.ask, deadline: question.deadline },
      };
    // Paused for a person, and the ask is not in the lists (it was answered a moment ago): still yours until the run moves.
    return { state: 'approval', column: 'needs_you', since: entered, need: null };
  }
  if (row.status === 'interrupted')
    return {
      state: 'interrupted',
      column: 'needs_you',
      since: entered,
      need: { kind: 'interrupted', effects_total: row.effects_total },
    };
  if (merge && ENDED.has(row.status))
    return {
      state: 'merge',
      column: 'needs_you',
      since: entered,
      need: {
        kind: 'merge',
        worktree_id: merge.worktree_id,
        branch: merge.branch,
        interrupted: merge.interrupted,
      },
    };
  switch (row.status) {
    case 'running':
      return row.stalled
        ? { state: 'stalled', column: 'needs_you', since: entered, need: { kind: 'stalled' } }
        : { state: 'working', column: 'working', since: entered, need: null };
    case 'queued':
      return { state: 'queued', column: 'idle', since: entered, need: null };
    case 'waiting_compute':
      return { state: 'waiting_node', column: 'idle', since: entered, need: null };
    case 'succeeded':
      return { state: 'done', column: 'done', since: entered, need: null };
    case 'failed':
      // Ancile lost it (a restart took it): not a failure of the run, never "done", and nothing to retry here.
      return row.error_code === VANISHED_CODE
        ? { state: 'stopped_by_ancile', column: 'done', since: entered, need: null }
        : { state: 'failed', column: 'done', since: entered, need: null };
    default:
      // Cancelled. A watchdog kill is Ancile's stop; the person's own Stop (or Stop everything) is a stop.
      // "Interrupted" is only the run that waits in Needs you for Retry or Stop (above).
      return row.stopped_by === 'watchdog'
        ? { state: 'stopped_by_ancile', column: 'done', since: entered, need: null }
        : { state: 'stopped', column: 'done', since: entered, need: null };
  }
}

/** The card for a run, or null when it is not agent work. */
export function cardOf(r: FleetRunRow, needs: Needs): FleetCard | null {
  if (!isAgentWork(r)) return null;
  const row = r.row;
  const p = place(r, needs);
  return {
    run_id: row.run_id,
    kind: row.kind,
    engine: row.engine,
    models: row.models,
    column: p.column,
    state: p.state,
    title: r.title,
    notebook_id: row.notebook_id,
    notebook_name: r.notebook_gone ? null : r.notebook_name,
    notebook_gone: r.notebook_gone,
    thread_id: row.thread_id,
    private: r.private,
    extension_id: row.extension_id,
    at: p.since,
    active_ms: row.active_ms,
    // An automation's own row never folds with its children; the children fold with each other.
    burst: row.parent_run_id ?? (row.kind === 'automation' ? null : row.trace_id),
    need: p.need,
  };
}

/** The statuses of a run that is not over: a session whose thread has one is not waiting for a message. */
const IN_PROGRESS: ReadonlySet<string> = new Set([
  'queued',
  'running',
  'waiting_approval',
  'waiting_compute',
  'interrupted',
]);

/**
 * One Idle card for an engine session that is open and waiting for the person's next message. It is a session, not
 * a run (its id is `session:<thread id>`), so it never folds, never needs you and is never dismissed. A session in a
 * private notebook keeps its title with the lock, as a run there does: the board is the person's own screen, and only
 * a desktop notification (which can show outside the app) leaves the words out.
 */
export function sessionCardOf(r: FleetSessionRow, now: number): FleetCard {
  const { session } = r;
  return {
    run_id: `${FLEET_SESSION_PREFIX}${session.thread_id}`,
    kind: session.engine === 'claude_code' ? 'claude_code' : 'engine',
    engine: session.engine,
    models: [],
    column: 'idle',
    state: 'open_session',
    title: r.title,
    notebook_id: r.notebook_id,
    notebook_name: r.notebook_gone ? null : r.notebook_name,
    notebook_gone: r.notebook_gone,
    thread_id: session.thread_id,
    private: r.private,
    extension_id: null,
    at: new Date(session.since > 0 ? session.since : now).toISOString(),
    active_ms: null,
    burst: null,
    need: null,
  };
}

/** The words a search looks in: what the card says, never a prompt or an answer. */
function haystack(c: FleetCard): string {
  const need =
    c.need?.kind === 'approval'
      ? [c.need.tool, c.need.action, c.need.resource, c.need.why?.text ?? '']
      : c.need?.kind === 'question'
        ? [c.need.ask]
        : c.need?.kind === 'merge'
          ? [c.need.branch ?? '']
          : [];
  return [
    c.title ?? '',
    c.notebook_name ?? '',
    c.models.join(' '),
    c.engine,
    c.kind,
    c.extension_id ?? '',
    FLEET_STATE_WORDS[c.state],
    c.run_id,
    ...need,
  ]
    .join(' ')
    .toLowerCase();
}

function matches(c: FleetCard, q: FleetQuery): boolean {
  if (q.notebook && c.notebook_id !== q.notebook) return false;
  if (q.engine && c.engine !== q.engine && !c.engine.startsWith(`${q.engine}:`)) return false;
  if (q.model && !c.models.includes(q.model)) return false;
  if (q.kind && c.kind !== q.kind) return false;
  if (q.q) {
    const hay = haystack(c);
    for (const w of q.q.toLowerCase().split(/\s+/).filter(Boolean)) if (!hay.includes(w)) return false;
  }
  return true;
}

const byNewest = (a: FleetCard, b: FleetCard) => b.at.localeCompare(a.at) || b.run_id.localeCompare(a.run_id);
const byLongestWaiting = (a: FleetCard, b: FleetCard) =>
  a.at.localeCompare(b.at) || a.run_id.localeCompare(b.run_id);

/** Fold the runs of one request. A group folds only when it has two or more runs, in different threads, in one state. */
function fold(cards: FleetCard[]): FleetItem[] {
  const groups = new Map<string, FleetCard[]>();
  const items: { at: string; item: FleetItem; run: string }[] = [];
  for (const c of cards) {
    if (c.burst === null) {
      items.push({ at: c.at, item: { type: 'run', card: c }, run: c.run_id });
      continue;
    }
    const k = `${c.burst}|${c.state}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  for (const [key, members] of groups) {
    const threads = members.map((m) => m.thread_id).filter((t): t is string => t !== null);
    const distinct = new Set(threads).size === threads.length;
    if (members.length < 2 || !distinct) {
      for (const c of members) items.push({ at: c.at, item: { type: 'run', card: c }, run: c.run_id });
      continue;
    }
    const sorted = [...members].sort(byNewest);
    const state = sorted[0]?.state as FleetState;
    const burst: FleetBurst = {
      type: 'burst',
      key: key.split('|')[0] as string,
      state,
      label: burstLabel(members.length, state),
      count: members.length,
      at: sorted[0]?.at as string,
      private: members.some((m) => m.private),
      cards: sorted.slice(0, BURST_SHOWN),
    };
    items.push({ at: burst.at, item: burst, run: sorted[0]?.run_id as string });
  }
  return items.sort((a, b) => b.at.localeCompare(a.at) || b.run.localeCompare(a.run)).map((x) => x.item);
}

const countRuns = (items: readonly FleetItem[]) =>
  items.reduce((n, i) => n + (i.type === 'burst' ? i.count : 1), 0);

export function buildBoard(input: BoardInput, query: FleetQuery): FleetBoard {
  const needs = needsOf(input);
  const edge = input.now - query.days * DAY_MS;
  const all: FleetCard[] = [];
  for (const r of input.runs) {
    const card = cardOf(r, needs);
    if (!card) continue;
    // Done keeps its window, and drops what this viewer dismissed. What waits, works or queues is never dropped.
    if (card.column === 'done' && (Date.parse(card.at) < edge || input.dismissed.has(card.run_id))) continue;
    all.push(card);
  }
  // A session waits for a message only while no run of its thread is going: then the run is the card.
  const going = new Set(
    input.runs.filter((r) => IN_PROGRESS.has(r.row.status) && r.row.thread_id).map((r) => r.row.thread_id),
  );
  for (const s of input.sessions) if (!going.has(s.session.thread_id)) all.push(sessionCardOf(s, input.now));

  const facet = (pick: (c: FleetCard) => { id: string; name: string }[]) => {
    const m = new Map<string, { id: string; name: string; count: number }>();
    for (const c of all) for (const f of pick(c)) m.set(f.id, { ...f, count: (m.get(f.id)?.count ?? 0) + 1 });
    return [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  };
  const facets = {
    notebooks: facet((c) =>
      c.notebook_id ? [{ id: c.notebook_id, name: c.notebook_name ?? 'Deleted notebook' }] : [],
    ),
    engines: facet((c) => [{ id: c.engine, name: c.engine }]),
    models: facet((c) => c.models.map((m) => ({ id: m, name: m }))),
    kinds: facet((c) => [{ id: c.kind, name: c.kind }]),
  };

  const kept = all.filter((c) => matches(c, query));
  const column = (id: FleetColumnId): FleetColumn => {
    const mine = kept.filter((c) => c.column === id);
    const items: FleetItem[] =
      id === 'needs_you'
        ? [...mine].sort(byLongestWaiting).map((card) => ({ type: 'run' as const, card }))
        : fold(mine);
    return {
      id,
      total: countRuns(items),
      items: items.slice(0, query.limit),
      more: items.length > query.limit,
    };
  };

  return {
    columns: [column('needs_you'), column('working'), column('done'), column('idle')],
    facets,
    generated_at: new Date(input.now).toISOString(),
    done_days: query.days,
    capped: input.capped,
  };
}
