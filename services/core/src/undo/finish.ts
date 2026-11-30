/**
 * ------------------------------------------------------------------
 *  Title    |  Applying one folder's undo plan
 *  Ref      |  spec LB5 (items 4 and 5) · service.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn a plan for one folder into the answer: which files
 *           |  go back, which are kept (changed since), and, unless it
 *           |  is a preview, do it: restore, take the "Undone"
 *           |  checkpoint, and put the project's git refs back when
 *           |  asked. The folder's lock is held by the caller.
 *  How      |  A preview reads the plan only. `mergeOutcome` adds
 *           |  one folder's answer to the whole undo's.
 * ------------------------------------------------------------------
 */

import { applyRefs, planRefs, type RefsPlan, type RefsRecord } from './refs';
import { type ApplyResult, apply, type PlanEntry } from './restore';
import type { ShadowStore } from './store';
import { nothing, type UndoFile, type UndoOutcome, type UndoRequest } from './types';

export function mergeOutcome(out: UndoOutcome, one: UndoOutcome, fid: string): void {
  for (const f of one.files) out.files.push({ ...f, folder_id: fid });
  for (const k of ['put_back', 'removed', 'kept', 'failed', 'already'] as const)
    out.counts[k] += one.counts[k];
  out.failed.push(...one.failed);
  out.too_large.push(...one.too_large);
  if (one.refs) {
    out.refs ??= { changes: [], not_undone: [], blocked: null, applied: false };
    out.refs.changes.push(...one.refs.changes);
    out.refs.not_undone.push(...one.refs.not_undone);
    out.refs.blocked ??= one.refs.blocked;
    out.refs.applied ||= one.refs.applied;
  }
  out.redo ||= one.redo;
}

/** Apply (or just report) a plan in one folder; the folder's lock is held by the caller. */
export async function finishPlan(
  store: ShadowStore,
  fid: string,
  plan: { entries: PlanEntry[]; already: number },
  req: UndoRequest,
  ctx: { before: string | null; undoId: string; sub: string; refs?: RefsRecord | null },
): Promise<{ outcome: UndoOutcome; after: string | null | undefined; beforeCommit: string | null }> {
  const out = nothing();
  out.counts.already = plan.already;
  const chosen: PlanEntry[] = [];
  for (const e of plan.entries) {
    const choice = req.choices?.[`${fid}:${e.path}`] ?? req.choices?.[e.path];
    const take = e.state === 'clean' || choice === 'take';
    const action: UndoFile['action'] = !take ? 'keep' : e.to ? 'put_back' : 'remove';
    out.files.push({
      path: e.path,
      action,
      folder_id: fid,
      ...(e.state === 'conflict' && { conflict: { cause: e.cause ?? 'outside', ...(e.by && { by: e.by }) } }),
    });
    if (take) chosen.push(e);
    else out.counts.kept++;
  }
  let refsPlan: RefsPlan | null = null;
  if (ctx.refs) refsPlan = await planRefs(store.folder, ctx.refs).catch(() => null);
  if (refsPlan && (refsPlan.changes.length || refsPlan.not_undone.length || refsPlan.blocked))
    out.refs = {
      changes: refsPlan.changes,
      not_undone: refsPlan.not_undone,
      blocked: refsPlan.blocked,
      applied: false,
    };
  if (req.preview) {
    out.counts.put_back = chosen.filter((e) => e.to).length;
    out.counts.removed = chosen.filter((e) => !e.to).length;
    return { outcome: out, after: undefined, beforeCommit: null };
  }
  let result: ApplyResult = { restored: [], removed: [], failed: [], tooLarge: [] };
  if (chosen.length) result = await apply(store, chosen);
  out.counts.put_back = result.restored.length;
  out.counts.removed = result.removed.length;
  out.counts.failed = result.failed.length;
  out.failed = result.failed.map((f) => ({ path: f.path, reason: f.reason }));
  out.too_large = result.tooLarge;
  let after: string | null = null;
  if (chosen.length) {
    const cp = await store.checkpointNow({
      kind: ctx.sub === 'Redo' ? 'redo' : 'undo',
      subject: ctx.sub === 'Redo' ? 'Redone' : 'Undone',
      undo: ctx.undoId,
      ...(ctx.before && { of: ctx.before }),
    });
    after = cp.commit;
  }
  if (req.refs && refsPlan && ctx.refs && !refsPlan.blocked && refsPlan.changes.length && out.refs) {
    const applied = await applyRefs(store.folder, refsPlan, ctx.refs);
    out.refs.applied = applied.applied.length > 0;
    out.refs.changes = applied.applied;
    for (const f of applied.failed) out.failed.push({ path: `branch ${f.name}`, reason: f.why });
  }
  out.redo = chosen.length > 0;
  return { outcome: out, after, beforeCommit: ctx.before ?? (await store.headCommit()) };
}
