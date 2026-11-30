/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: the compaction refresh
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (3.7, HO2b) · prompts/threads/compact.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When a thread is compacted, the same model call also
 *           |  returns the goal, plan, decisions, open questions and
 *           |  next step as a typed block. This reads that block and
 *           |  works out which events it makes.
 *  How      |  `splitCompaction` cuts the reply at the marker line:
 *           |  the summary before it, a JSON block after it. The block
 *           |  is read leniently (lines are made one line and cut to
 *           |  length) and is null if it cannot be read, which is a
 *           |  failed refresh: the last state stays and `summary.failed`
 *           |  is recorded. `refreshEvents` turns a block into events
 *           |  against the current state: nothing that is already there
 *           |  is written again, a decision the person removed or
 *           |  reworded is not brought back, open questions the model
 *           |  made earlier and no longer lists are closed, and the
 *           |  fold keeps a person's goal, plan and next step. It ends
 *           |  with `summary.refreshed`.
 *  Note     |  Nothing here calls a model or reads thread text. The
 *           |  block is the model's own words, trust `own`.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { RefreshBlock, type TaskState } from '@nvx/contracts';
import { decisionKey } from './fold';

/** The line a compaction reply puts between its summary and the typed block. */
export const REFRESH_MARKER = '=== task state ===';

/** One line, cut to length at a word where it can be. */
function oneLine(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const flat = v.replace(/\s+/g, ' ').trim();
  if (!flat) return null;
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).trimEnd()}…`;
}

const strings = (v: unknown, max: number, count: number): string[] =>
  (Array.isArray(v) ? v : [])
    .map((x) => oneLine(x, max))
    .filter((x): x is string => x !== null)
    .slice(0, count);

/** A model's JSON, made safe: unknown keys dropped, lines shortened, lists capped. Null if it is not an object. */
export function cleanBlock(raw: unknown): RefreshBlock | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const decisions = (Array.isArray(o.decisions) ? o.decisions : [])
    .map((d) => {
      if (!d || typeof d !== 'object') return null;
      const x = d as Record<string, unknown>;
      const what = oneLine(x.what, 300);
      const why = oneLine(x.why, 400);
      return what && why ? { what, why } : null;
    })
    .filter((d): d is { what: string; why: string } => d !== null)
    .slice(0, 20);
  const parsed = RefreshBlock.safeParse({
    goal: oneLine(o.goal, 300),
    plan: strings(o.plan, 200, 12),
    decisions,
    open_questions: strings(o.open_questions, 200, 10),
    next: oneLine(o.next, 300),
  });
  return parsed.success ? parsed.data : null;
}

export interface Split {
  /** The summary: everything before the marker (the whole reply if there is no marker). */
  summary: string;
  /** The typed block, or null if the reply had none or it could not be read. */
  block: RefreshBlock | null;
}

/** Cut a compaction reply into its summary and its typed block. The last marker wins. */
export function splitCompaction(reply: string): Split {
  const at = reply.lastIndexOf(REFRESH_MARKER);
  if (at < 0) return { summary: reply.trim(), block: null };
  const summary = reply.slice(0, at).trim();
  const tail = reply.slice(at + REFRESH_MARKER.length);
  const start = tail.indexOf('{');
  const end = tail.lastIndexOf('}');
  if (start < 0 || end <= start) return { summary, block: null };
  try {
    return { summary, block: cleanBlock(JSON.parse(tail.slice(start, end + 1))) };
  } catch {
    return { summary, block: null };
  }
}

/** An open question's id: the same words always give the same id, so a refresh does not stack copies. */
export const questionId = (text: string): string =>
  `q_${createHash('sha256').update(text.toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12)}`;

export interface PlannedEvent {
  kind: string;
  payload: unknown;
}

/**
 * The events a block makes against the current state. The fold decides who wins (a person's goal, plan and
 * next step stay); this only avoids writing what is already there, so the log does not grow by repeats.
 */
export function refreshEvents(
  state: TaskState | null,
  block: RefreshBlock,
  summaryIds: string[],
): PlannedEvent[] {
  const out: PlannedEvent[] = [];
  if (block.goal && block.goal !== state?.goal?.text)
    out.push({ kind: 'goal.set', payload: { text: block.goal, source: 'model' } });
  if (block.plan.length && JSON.stringify(block.plan) !== JSON.stringify(state?.plan ?? []))
    out.push({ kind: 'plan.set', payload: { steps: block.plan, source: 'model' } });
  const have = new Set([
    ...(state?.decisions ?? []).map((d) => decisionKey(d.what)),
    ...(state?.dismissed ?? []),
  ]);
  for (const d of block.decisions) {
    const key = decisionKey(d.what);
    if (have.has(key)) continue;
    have.add(key);
    out.push({ kind: 'decision.made', payload: { what: d.what, why: d.why } });
  }
  const listed = new Set<string>();
  for (const q of block.open_questions) {
    const id = questionId(q);
    listed.add(id);
    const known = state?.items.find((i) => i.item_id === id);
    if (!known?.open || known.text !== q)
      out.push({ kind: 'item.opened', payload: { item_id: id, item_kind: 'question', text: q } });
  }
  // A question an earlier refresh listed and this one does not has been answered: close it. Questions the
  // person added, and items from approvals or tools, have other ids and are not touched.
  for (const i of state?.items ?? [])
    if (i.open && i.item_id.startsWith('q_') && !listed.has(i.item_id))
      out.push({ kind: 'item.closed', payload: { item_id: i.item_id } });
  if (block.next && block.next !== state?.next)
    out.push({ kind: 'next.set', payload: { text: block.next, source: 'model' } });
  out.push({ kind: 'summary.refreshed', payload: { summary_ids: summaryIds.slice(0, 8) } });
  return out;
}
