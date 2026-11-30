/**
 * ------------------------------------------------------------------
 *  Title    |  Lean context: tools nobody uses
 *  Ref      |  RF1a · conductor/
 *           |  tool-offer.ts · tools/demand.ts (find_tools)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A notebook whose threads never use a tool stops paying
 *           |  for its definition in every request of every new
 *           |  thread. find_tools still finds it, and using it brings
 *           |  it back.
 *  How      |  Evidence per notebook and tool: prompts it was offered
 *           |  in and not used, the threads those were in, and whether
 *           |  it was ever used here. A tool is left out once it went
 *           |  unused in 10 prompts across 2 threads, or in 5
 *           |  threads; a risky tool (one that changes things) needs
 *           |  three times that; work tools (files, the terminal,
 *           |  sources, memory, find_tools) are never left out; a
 *           |  tool ever used here never is. What is decided waits
 *           |  until the notebook has rested an hour (longer than a
 *           |  prompt cache lives), then applies to new threads only.
 *  Note     |  Ported from TokenEconomizer's tool pruning (Microsoft,
 *           |  Apache-2.0; plugin/fold.py enough_evidence,
 *           |  toolprune/stage.py), rewritten in TypeScript. Changed:
 *           |  Ancile owns its threads' tool block, so nothing is
 *           |  written into an agent's settings, and using a left-out
 *           |  tool brings it back (TokenEconomizer has no such path).
 * ------------------------------------------------------------------
 */

import { LEAN_RULES, SOURCE_TOOL_NAMES } from '@nvx/contracts';
import { approxTokens } from '../memory/inject';
import type { ToolSpec } from '../tools/registry';

export type LeanRules = typeof LEAN_RULES;

export interface ToolEvidence {
  tool: string;
  prompts: number;
  /** Distinct threads the unused prompts were in (at most 16). */
  threads: string[];
  used: boolean;
}

export interface LeanState {
  left_out: string[];
  pending: string[];
  proposed: string[];
  kept: string[];
  /** left_out and pending before the last change. */
  undo: { left_out: string[]; pending: string[] } | null;
  applied_at: string | null;
  last_active_at: string | null;
}

export const emptyLean = (): LeanState => ({
  left_out: [],
  pending: [],
  proposed: [],
  kept: [],
  undo: null,
  applied_at: null,
  last_active_at: null,
});

export const MAX_THREADS = 16;

/** The tools a thread works with: never left out, however rarely used. */
const WORK =
  /^(fs_(read|list|write)|terminal_|test_run|python_run|command_output|find_tools|load_tools|mcp_call|memory_|read_source|list_sources|notebook_search)/;

export const isProtected = (name: string) => WORK.test(name) || SOURCE_TOOL_NAMES.includes(name);

/** A tool that changes something: leaving it out costs more if it was needed after all. */
export const isRisky = (t: Pick<ToolSpec, 'readOnly' | 'destructive'>) =>
  t.readOnly !== true || t.destructive;

/** Enough evidence that this tool is not used here. */
export function enoughEvidence(ev: ToolEvidence, risky: boolean, r: LeanRules = LEAN_RULES): boolean {
  if (ev.used) return false;
  const f = risky ? r.riskyFactor : 1;
  const threads = ev.threads.length;
  return (ev.prompts >= r.prompts * f && threads >= r.minThreads * f) || threads >= r.threads * f;
}

/** One finished prompt: what was offered and what was used. Pure, for the in-memory store and tests. */
export function foldEvidence(
  rows: ReadonlyMap<string, ToolEvidence>,
  q: { threadId: string; offered: readonly string[]; used: readonly string[] },
): Map<string, ToolEvidence> {
  const out = new Map([...rows].map(([k, v]) => [k, { ...v, threads: [...v.threads] }]));
  const used = new Set(q.used);
  for (const name of used) {
    const r = out.get(name) ?? { tool: name, prompts: 0, threads: [], used: false };
    out.set(name, { ...r, used: true });
  }
  for (const name of new Set(q.offered)) {
    if (used.has(name)) continue;
    const r = out.get(name) ?? { tool: name, prompts: 0, threads: [], used: false };
    if (r.used) continue;
    const threads =
      r.threads.includes(q.threadId) || r.threads.length >= MAX_THREADS
        ? r.threads
        : [...r.threads, q.threadId];
    out.set(name, { ...r, prompts: r.prompts + 1, threads });
  }
  return out;
}

/** Tools with enough evidence that are not already decided, kept by the person, or protected. */
export function candidates(
  specs: readonly ToolSpec[],
  evidence: ReadonlyMap<string, ToolEvidence>,
  s: LeanState,
  r: LeanRules = LEAN_RULES,
): string[] {
  const decided = new Set([...s.left_out, ...s.pending, ...s.proposed, ...s.kept]);
  return specs
    .filter((t) => !decided.has(t.name) && !isProtected(t.name))
    .filter((t) => {
      const ev = evidence.get(t.name);
      return !!ev && enoughEvidence(ev, isRisky(t), r);
    })
    .map((t) => t.name)
    .sort();
}

/** What a tool's definition costs in every request, in tokens. */
export function toolTokens(t: Pick<ToolSpec, 'name' | 'description' | 'inputSchema'>): number {
  return approxTokens(
    JSON.stringify({ name: t.name, description: t.description, input_schema: t.inputSchema ?? {} }),
  );
}

export const rested = (s: LeanState, now: number, r: LeanRules = LEAN_RULES) =>
  !s.last_active_at || now - Date.parse(s.last_active_at) >= r.idleMs;

/**
 * A new thread is starting. New candidates are queued (Auto, outside a private notebook) or proposed; what is
 * queued applies only when the notebook has rested; tools used since are given back. Returns the next state.
 */
export function atNewThread(
  s: LeanState,
  q: {
    specs: readonly ToolSpec[];
    evidence: ReadonlyMap<string, ToolEvidence>;
    applies: boolean;
    now: number;
  },
  r: LeanRules = LEAN_RULES,
): LeanState {
  const used = (n: string) => q.evidence.get(n)?.used === true;
  let next: LeanState = {
    ...s,
    left_out: s.left_out.filter((n) => !used(n)),
    pending: s.pending.filter((n) => !used(n)),
    proposed: s.proposed.filter((n) => !used(n)),
  };
  const fresh = candidates(q.specs, q.evidence, next, r);
  if (fresh.length) {
    if (q.applies) next = { ...next, pending: [...next.pending, ...fresh].sort() };
    else next = { ...next, proposed: [...next.proposed, ...fresh].sort() };
  }
  if (next.pending.length && rested(s, q.now, r)) {
    next = {
      ...next,
      undo: { left_out: next.left_out, pending: next.pending },
      left_out: [...new Set([...next.left_out, ...next.pending])].sort(),
      pending: [],
      applied_at: new Date(q.now).toISOString(),
    };
  }
  return { ...next, last_active_at: new Date(q.now).toISOString() };
}

/** A finished turn used these tools: they come back to new threads and are not proposed again. */
export function bringBack(s: LeanState, used: readonly string[]): LeanState {
  const u = new Set(used);
  if (![...s.left_out, ...s.pending, ...s.proposed].some((n) => u.has(n))) return s;
  return {
    ...s,
    left_out: s.left_out.filter((n) => !u.has(n)),
    pending: s.pending.filter((n) => !u.has(n)),
    proposed: s.proposed.filter((n) => !u.has(n)),
  };
}

export type LeanAct =
  | { action: 'accept'; tools?: string[] | undefined }
  | { action: 'dismiss'; tools?: string[] | undefined }
  | { action: 'give_back'; tools: string[] }
  | { action: 'undo' };

/** The person's answer. Accepted tools wait for the notebook to rest, like Auto's own. */
export function actOn(s: LeanState, a: LeanAct, now: number): LeanState {
  const pick = (list: string[], tools?: string[]) => (tools ? list.filter((n) => tools.includes(n)) : list);
  const at = new Date(now).toISOString();
  switch (a.action) {
    case 'accept': {
      const take = pick(s.proposed, a.tools);
      return {
        ...s,
        undo: { left_out: s.left_out, pending: s.pending },
        proposed: s.proposed.filter((n) => !take.includes(n)),
        pending: [...new Set([...s.pending, ...take])].sort(),
        applied_at: at,
      };
    }
    case 'dismiss': {
      const take = pick(s.proposed, a.tools);
      return {
        ...s,
        proposed: s.proposed.filter((n) => !take.includes(n)),
        kept: [...new Set([...s.kept, ...take])].sort(),
      };
    }
    case 'give_back': {
      const back = new Set(a.tools);
      return {
        ...s,
        undo: { left_out: s.left_out, pending: s.pending },
        left_out: s.left_out.filter((n) => !back.has(n)),
        pending: s.pending.filter((n) => !back.has(n)),
        proposed: s.proposed.filter((n) => !back.has(n)),
        kept: [...new Set([...s.kept, ...a.tools])].sort(),
        applied_at: at,
      };
    }
    case 'undo': {
      const u = s.undo;
      if (!u) return s;
      // What the change left out or queued comes back and is kept (never queued again by itself);
      // what it gave back is left out again.
      const before = new Set([...u.left_out, ...u.pending]);
      const after = new Set([...s.left_out, ...s.pending]);
      const moved = s.left_out.filter((n) => !u.left_out.includes(n));
      const added = [...after].filter((n) => !before.has(n));
      const removed = new Set([...before].filter((n) => !after.has(n)));
      return {
        ...s,
        left_out: u.left_out,
        pending: u.pending.filter((n) => !moved.includes(n)),
        kept: [...new Set([...s.kept.filter((n) => !removed.has(n)), ...moved, ...added])].sort(),
        undo: null,
        applied_at: at,
      };
    }
  }
}
