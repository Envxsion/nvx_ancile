/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: the fold
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (HO2a) · DESIGN.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn a run's event log into its task state, the same
 *           |  way every time: the goal, decisions with reasons, the
 *           |  files that really changed, open items, the next step
 *           |  and which steps may have run.
 *  How      |  `foldEvents(base, events)` is pure: no clock, no
 *           |  randomness, no input but its arguments. Folding the
 *           |  whole log, or the last event onto the cached state,
 *           |  gives the same state (a test proves both, and again
 *           |  after reading each version through its upcaster). A
 *           |  run starts from the state of the run before it.
 *  Note     |  A person's goal is never replaced by a model's (a
 *           |  refresh cannot overwrite what you wrote); the title is
 *           |  replaced by either. The first `hash_before` of a file
 *           |  is kept, so the state says what the file was before the
 *           |  run touched it. A cancelled or expired approval becomes
 *           |  an open item. The lists are capped (STATE_CAPS); what
 *           |  falls off, oldest first, is counted in `folded`.
 * ------------------------------------------------------------------
 */

import {
  STATE_CAPS,
  type StateEventBody,
  type StateTrust,
  TASK_STATE_VERSION,
  type TaskState,
} from '@nvx/contracts';

type Item = TaskState['items'][number];
type TaskFile = TaskState['files'][number];
type TaskApproval = TaskState['approvals'][number];
type Step = TaskState['steps'][number];
type Decision = TaskState['decisions'][number];

/** The state of a run that has recorded nothing yet. */
export function emptyState(): TaskState {
  return {
    v: TASK_STATE_VERSION,
    goal: null,
    plan: [],
    plan_source: null,
    next_source: null,
    dismissed: [],
    decisions: [],
    files: [],
    notes: [],
    memory_proposals: [],
    sources: [],
    approvals: [],
    items: [],
    next: null,
    steps: [],
    handoff: null,
    resume: null,
    summary_ids: [],
    env: null,
    refreshed_seq: null,
    refresh_failed_seq: null,
    folded: { decisions: 0, closed_items: 0, files: 0, steps: 0 },
    last_seq: 0,
  };
}

const GOAL_RANK = { title: 0, model: 1, person: 2 } as const;

/** One event onto a state. Returns a new state; the argument is not changed. */
export function applyEvent(
  prev: TaskState,
  seq: number,
  body: StateEventBody,
  trust?: StateTrust,
): TaskState {
  const s: TaskState = { ...prev, last_seq: Math.max(prev.last_seq, seq) };
  switch (body.kind) {
    case 'goal.set': {
      const { text, source } = body.payload;
      if (s.goal && GOAL_RANK[source] < GOAL_RANK[s.goal.source]) return s;
      return { ...s, goal: { text, source, ...(trust && source !== 'title' && { trust }) } };
    }
    case 'plan.set': {
      const source = body.payload.source ?? 'model';
      // A model's refresh never replaces a plan the person wrote.
      if (s.plan_source === 'person' && source !== 'person') return s;
      return { ...s, plan: [...body.payload.steps], plan_source: source };
    }
    case 'decision.made': {
      const decisions: Decision[] = [
        ...s.decisions,
        { seq, ...body.payload, ...(trust && trust !== 'own' && { trust }) },
      ];
      const over = Math.max(0, decisions.length - STATE_CAPS.decisions);
      return {
        ...s,
        decisions: over ? decisions.slice(over) : decisions,
        folded: { ...s.folded, decisions: s.folded.decisions + over },
      };
    }
    case 'file.touched': {
      const p = body.payload;
      const at = s.files.findIndex((f) => f.path === p.path);
      const entry: TaskFile = {
        path: p.path,
        // What the file was before the run first changed it stays; a later touch cannot rewrite it.
        hash_before: at >= 0 ? (s.files[at] as TaskFile).hash_before : p.hash_before,
        hash_after: p.hash_after,
        status: p.status,
        call_id: p.call_id,
        seq,
      };
      let files: TaskFile[];
      if (at >= 0) files = s.files.map((f, i) => (i === at ? entry : f));
      else files = [...s.files, entry];
      const over = Math.max(0, files.length - STATE_CAPS.files);
      return {
        ...s,
        files: over ? files.slice(over) : files,
        folded: { ...s.folded, files: s.folded.files + over },
      };
    }
    case 'note.touched': {
      const { note_id, ref } = body.payload;
      return { ...s, notes: [...s.notes.filter((n) => n.note_id !== note_id), { note_id, ref, seq }] };
    }
    case 'memory.proposed':
      return s.memory_proposals.includes(body.payload.proposal_id)
        ? s
        : { ...s, memory_proposals: [...s.memory_proposals, body.payload.proposal_id] };
    case 'source.used': {
      const { id, version } = body.payload;
      return { ...s, sources: [...s.sources.filter((x) => x.id !== id), { id, version }] };
    }
    case 'approval.opened': {
      const { id, what } = body.payload;
      const a: TaskApproval = { id, what, state: 'open' };
      return { ...s, approvals: [...s.approvals.filter((x) => x.id !== id), a] };
    }
    case 'approval.settled': {
      const { id, outcome } = body.payload;
      const known = s.approvals.find((x) => x.id === id);
      const what = known?.what ?? 'An approval';
      const approvals = known
        ? s.approvals.map((x) => (x.id === id ? { ...x, state: outcome } : x))
        : [...s.approvals, { id, what, state: outcome }];
      // A cancelled or expired approval is work nobody decided: it becomes an open item.
      if (outcome === 'cancelled' || outcome === 'expired') {
        const item: Item = {
          item_id: `approval:${id}`,
          kind: 'todo',
          text: `${what} was ${outcome === 'cancelled' ? 'cancelled' : 'not answered'}`.slice(0, 200),
          open: true,
          seq,
        };
        return { ...s, approvals, items: [...s.items.filter((i) => i.item_id !== item.item_id), item] };
      }
      // A decision (allowed or denied) settles any open item an earlier cancel made for it.
      return {
        ...s,
        approvals,
        items: s.items.map((i) => (i.item_id === `approval:${id}` ? { ...i, open: false } : i)),
      };
    }
    case 'item.opened': {
      const { item_id, item_kind, text } = body.payload;
      const item: Item = { item_id, kind: item_kind, text, open: true, seq };
      return { ...s, items: [...s.items.filter((i) => i.item_id !== item_id), item] };
    }
    case 'item.closed': {
      const items = s.items.map((i) => (i.item_id === body.payload.item_id ? { ...i, open: false } : i));
      return capClosed({ ...s, items });
    }
    case 'next.set': {
      const source = body.payload.source ?? 'model';
      if (s.next_source === 'person' && source !== 'person') return s;
      return { ...s, next: body.payload.text, next_source: source };
    }
    case 'step.starting': {
      const { step, key, tool } = body.payload;
      const st: Step = { step, key, tool, state: 'open', outcome: null, seq };
      return { ...s, steps: [...s.steps.filter((x) => x.key !== key), st] };
    }
    case 'step.settled': {
      const { step, key, outcome } = body.payload;
      const known = s.steps.find((x) => x.key === key);
      const st: Step = { step, key, tool: known?.tool ?? null, state: 'settled', outcome, seq };
      return capSteps({ ...s, steps: [...s.steps.filter((x) => x.key !== key), st] });
    }
    case 'handoff.made':
      return { ...s, handoff: { to: body.payload.to, critical: body.payload.critical, confirmed: false } };
    case 'handoff.confirmed':
      return s.handoff ? { ...s, handoff: { ...s.handoff, confirmed: true } } : s;
    case 'resume.checked':
      return { ...s, resume: { seq, mismatches: body.payload.mismatches } };
    case 'summary.refreshed':
      return {
        ...s,
        summary_ids: [...body.payload.summary_ids],
        refreshed_seq: seq,
        refresh_failed_seq: null,
      };
    case 'env.recorded':
      return { ...s, env: { ...body.payload, seq } };
    case 'summary.failed':
      // The state stays as the last refresh left it; this says the newer one could not be made.
      return { ...s, refresh_failed_seq: seq };
    case 'decision.edited': {
      const { decision_seq, what, why } = body.payload;
      // A decision that has since folded away is not there to edit: the edit is a no-op, never a new line.
      const old = s.decisions.find((d) => d.seq === decision_seq);
      if (!old) return s;
      return {
        ...s,
        decisions: s.decisions.map((d) => (d.seq === decision_seq ? { ...d, what, why } : d)),
        dismissed: dismiss(s.dismissed, old.what),
      };
    }
    case 'decision.removed': {
      const old = s.decisions.find((d) => d.seq === body.payload.decision_seq);
      return {
        ...s,
        decisions: s.decisions.filter((d) => d.seq !== body.payload.decision_seq),
        dismissed: old ? dismiss(s.dismissed, old.what) : s.dismissed,
      };
    }
    default: {
      const never: never = body;
      return never;
    }
  }
}

/** How a decision is compared: without case or runs of spaces, and no longer than a key needs. */
export const decisionKey = (what: string): string =>
  what.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 120);

const DISMISSED_MAX = 100;
function dismiss(list: readonly string[], what: string): string[] {
  const key = decisionKey(what);
  return list.includes(key) ? [...list] : [...list, key].slice(-DISMISSED_MAX);
}

/** Closed items past the cap fall off, oldest first, and are counted. Open items are never dropped. */
function capClosed(s: TaskState): TaskState {
  const closed = s.items.filter((i) => !i.open);
  const over = closed.length - STATE_CAPS.closed_items;
  if (over <= 0) return s;
  const drop = new Set(
    [...closed]
      .sort((a, b) => a.seq - b.seq)
      .slice(0, over)
      .map((i) => i.item_id),
  );
  return {
    ...s,
    items: s.items.filter((i) => !drop.has(i.item_id)),
    folded: { ...s.folded, closed_items: s.folded.closed_items + over },
  };
}

/** Settled steps past the cap fall off, oldest first. A step still open is never dropped: it may have run. */
function capSteps(s: TaskState): TaskState {
  const settled = s.steps.filter((x) => x.state === 'settled');
  const over = settled.length - STATE_CAPS.settled_steps;
  if (over <= 0) return s;
  const drop = new Set(
    [...settled]
      .sort((a, b) => a.seq - b.seq)
      .slice(0, over)
      .map((x) => x.key),
  );
  return {
    ...s,
    steps: s.steps.filter((x) => !drop.has(x.key)),
    folded: { ...s.folded, steps: s.folded.steps + over },
  };
}

/** Fold a log onto a base state (the run before it, or nothing). Events apply in seq order. */
export function foldEvents(
  base: TaskState | null,
  events: readonly { seq: number; body: StateEventBody; trust?: StateTrust }[],
): TaskState {
  let s = base ?? emptyState();
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) s = applyEvent(s, e.seq, e.body, e.trust);
  return s;
}

/**
 * The steps that started and never settled. If the run is no longer working these "may have run": the effect
 * may have happened, so a resume shows them and asks, and never runs them again silently.
 */
export function openSteps(s: TaskState): Step[] {
  return s.steps.filter((x) => x.state === 'open');
}

/**
 * A run starts from the state of the run before it on the same branch. Its numbering carries on from there
 * (so the order of things across runs is never ambiguous), its settled steps are history and drop away, a step
 * still open stays (it may have run), and the last resume check belongs to the run that made it.
 */
export function startFrom(base: TaskState | null): TaskState {
  if (!base) return emptyState();
  return { ...base, steps: base.steps.filter((x) => x.state === 'open'), resume: null };
}
