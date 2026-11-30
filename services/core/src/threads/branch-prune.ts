/**
 * ------------------------------------------------------------------
 *  Title    |  Earlier branches: which can go
 *  Ref      |  NB2 (the design)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The third storage limit, "Earlier branches in threads:
 *           |  keep up to N GB", removes branches made by editing a
 *           |  message or regenerating a reply that are not on a
 *           |  thread's current path. This is the part that must not be
 *           |  wrong: the pure decision of what may go, with no
 *           |  database in it.
 *  How      |  Per thread: the active path is the ancestors of the
 *           |  deepest leaf under the active head (as the tree and path
 *           |  routes read it). Seeds are never removed: the active
 *           |  path, anything written or viewed in the last 7 days,
 *           |  anything kept, anything a reference spares, anything
 *           |  still being answered, and every ancestor of a seed.
 *           |  What is left is cut into units: each is a whole off-path
 *           |  subtree. planBranches takes whole units, oldest touch
 *           |  first, until what is left fits the limit.
 *  Note     |  NOT YET WIRED: nothing calls this in a running Core.
 *           |  The adapter (sizes, marks, references, the delete) is
 *           |  the next step in NB2-branches.md section 10. A unit is
 *           |  removed whole or not at all; the last one may overshoot.
 * ------------------------------------------------------------------
 */

const DAY_MS = 86_400_000;
/** A branch touched this recently is never removed. */
export const BRANCH_GRACE_DAYS = 7;

export interface PruneMessage {
  id: string;
  parent_id: string | null;
  created_at: string;
  /** Stored size of the message: text, parts, tool results (and the images only it uses, when the adapter counts them). */
  size_bytes: number;
  status: 'pending' | 'streaming' | 'complete' | 'stopped' | 'error';
  /** Written by the Claude Code mapper: a removed one would come back at the next sync, so it is spared. */
  claude_code?: boolean;
}

export interface PruneMark {
  viewed_at: string | null;
  kept_at: string | null;
}

export interface PruneThread {
  id: string;
  /** Live messages only (deleted_at null). */
  messages: PruneMessage[];
  active_head_id: string | null;
  marks: ReadonlyMap<string, PruneMark>;
  /** Messages a reference spares: a named branch, a pinned summary, a proposal, a note, a copy elsewhere, a pending approval, a draft. */
  spared: ReadonlySet<string>;
}

/** One off-path subtree that can be removed whole. */
export interface PruneUnit {
  thread_id: string;
  /** Its top message (the one that hangs from a protected parent, or from nothing). */
  root_id: string;
  /** The fork it hangs from, null when it is a root of its own (an edited first message). */
  fork_id: string | null;
  message_ids: string[];
  bytes: number;
  /** The latest time anything in it was written or viewed. Oldest goes first. */
  touch: string;
}

export interface ThreadPlan {
  active: Set<string>;
  protected: Set<string>;
  units: PruneUnit[];
  /** What the limit measures in this thread: live messages off the active path. */
  used_bytes: number;
}

const ms = (iso: string) => Date.parse(iso);

/** The deepest leaf under `startId`, following the newest child at each step (as threads/tree.ts does). */
function deepestFrom(start: string, kids: Map<string, PruneMessage[]>): string {
  let cur = start;
  for (let guard = 0; guard < 1_000_000; guard++) {
    const next = kids.get(cur);
    if (!next?.length) return cur;
    cur = (next[next.length - 1] as PruneMessage).id;
  }
  return cur;
}

/** What may go from one thread, and what is kept and why. Pure. */
export function planThread(t: PruneThread, now: Date, graceDays = BRANCH_GRACE_DAYS): ThreadPlan {
  const byId = new Map(t.messages.map((m) => [m.id, m] as const));
  const kids = new Map<string, PruneMessage[]>();
  const roots: PruneMessage[] = [];
  // Siblings ordered by creation, then id, so "newest" is the same everywhere.
  const ordered = [...t.messages].sort(
    (a, b) => ms(a.created_at) - ms(b.created_at) || a.id.localeCompare(b.id),
  );
  for (const m of ordered) {
    if (m.parent_id !== null && byId.has(m.parent_id)) {
      const list = kids.get(m.parent_id) ?? [];
      list.push(m);
      kids.set(m.parent_id, list);
    } else roots.push(m);
  }
  const parentOf = (id: string) => {
    const p = byId.get(id)?.parent_id;
    return p && byId.has(p) ? p : null;
  };

  // The active path: ancestors of the deepest leaf under the head, or under the newest root.
  const active = new Set<string>();
  const start = t.active_head_id && byId.has(t.active_head_id) ? t.active_head_id : roots.at(-1)?.id;
  if (start) {
    for (let id: string | null = deepestFrom(start, kids); id; id = parentOf(id)) active.add(id);
    // The head itself stays even when it is not a leaf.
    for (let id: string | null = start; id; id = parentOf(id)) active.add(id);
  }

  const cutoff = now.getTime() - graceDays * DAY_MS;
  const touch = (m: PruneMessage) => {
    const viewed = t.marks.get(m.id)?.viewed_at;
    return viewed && ms(viewed) > ms(m.created_at) ? viewed : m.created_at;
  };

  // Seeds: never removed.
  const seeds = new Set<string>(active);
  const keep = (id: string) => {
    // A kept message protects everything that follows it.
    const seen = new Set<string>();
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop() as string;
      if (seen.has(cur)) continue;
      seen.add(cur);
      seeds.add(cur);
      for (const k of kids.get(cur) ?? []) stack.push(k.id);
    }
  };
  for (const m of t.messages) {
    if (ms(touch(m)) > cutoff) seeds.add(m.id);
    // A branch viewed lately is viewed whole: the marked message, what follows it and what it hangs from stay.
    const viewed = t.marks.get(m.id)?.viewed_at;
    if (viewed && ms(viewed) > cutoff) keep(m.id);
    if (t.spared.has(m.id)) seeds.add(m.id);
    if (m.status === 'pending' || m.status === 'streaming') seeds.add(m.id);
    if (m.claude_code) seeds.add(m.id);
    if (t.marks.get(m.id)?.kept_at) keep(m.id);
  }
  // Every ancestor of a seed stays (a kept message needs its parents).
  const prot = new Set<string>(seeds);
  for (const id of seeds) for (let p = parentOf(id); p && !prot.has(p); p = parentOf(p)) prot.add(p);

  // Units: whole off-path subtrees whose parent is protected (or that have no parent).
  const units: PruneUnit[] = [];
  let used = 0;
  for (const m of t.messages) if (!active.has(m.id)) used += m.size_bytes;
  for (const m of ordered) {
    if (prot.has(m.id)) continue;
    const p = parentOf(m.id);
    if (p !== null && !prot.has(p)) continue;
    const ids: string[] = [];
    let bytes = 0;
    let latest = touch(m);
    const stack = [m.id];
    while (stack.length) {
      const cur = stack.pop() as string;
      const msg = byId.get(cur) as PruneMessage;
      ids.push(cur);
      bytes += msg.size_bytes;
      if (ms(touch(msg)) > ms(latest)) latest = touch(msg);
      for (const k of kids.get(cur) ?? []) stack.push(k.id);
    }
    units.push({ thread_id: t.id, root_id: m.id, fork_id: p, message_ids: ids, bytes, touch: latest });
  }
  return { active, protected: prot, units, used_bytes: used };
}

export interface BranchPlan {
  /** Units to remove, oldest first. */
  remove: PruneUnit[];
  freed_bytes: number;
  threads: number;
  messages: number;
  /** What the limit measures, over every thread. */
  used_bytes: number;
  /** Bytes that cannot go for the reasons above (the active path is not counted: the limit does not measure it). */
  held_bytes: number;
}

/**
 * Take whole units across all threads, oldest touch first, until what is left fits `limitBytes`.
 * A met budget, or no limit, takes nothing.
 */
export function planBranches(
  threads: PruneThread[],
  limitBytes: number | null,
  now: Date,
  graceDays = BRANCH_GRACE_DAYS,
): BranchPlan {
  const plans = threads.map((t) => planThread(t, now, graceDays));
  const all = plans.flatMap((p) => p.units);
  const used = plans.reduce((n, p) => n + p.used_bytes, 0);
  const removable = all.reduce((n, u) => n + u.bytes, 0);
  const out: PruneUnit[] = [];
  let left = used;
  if (limitBytes !== null) {
    for (const u of [...all].sort(
      (a, b) => ms(a.touch) - ms(b.touch) || a.root_id.localeCompare(b.root_id),
    )) {
      if (left <= limitBytes) break;
      out.push(u);
      left -= u.bytes;
    }
  }
  return {
    remove: out,
    freed_bytes: used - left,
    threads: new Set(out.map((u) => u.thread_id)).size,
    messages: out.reduce((n, u) => n + u.message_ids.length, 0),
    used_bytes: used,
    held_bytes: used - removable,
  };
}
