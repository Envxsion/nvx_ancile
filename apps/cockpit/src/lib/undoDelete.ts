/**
 * ------------------------------------------------------------------
 *  Title    |  Delete a source or a notebook, Undo first
 *  Ref      |  CX1 §1 (destructive, undo-first) · CX1b · HI1 section 3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Deleting a source or a notebook happens at once and
 *           |  shows an Undo toast, in place of a confirm dialog. The
 *           |  delete is Core's: the item goes to Recently deleted
 *           |  straight away, so a reload, a closed window or a Core
 *           |  restart inside the Undo window changes nothing. Undo
 *           |  restores it from Recently deleted, with its history.
 *  How      |  `deleteWithUndo` hides the item in every list, runs
 *           |  the existing delete, and toasts with Undo for ten
 *           |  seconds. If the delete fails, nothing was deleted: the
 *           |  hold is released, the item is back, and the person is
 *           |  told. Undo calls `restore` (Recently deleted's own
 *           |  restore). After the window the toast goes and the item
 *           |  stays in Recently deleted, where Restore still finds
 *           |  it for 30 days (a source included).
 *  Note     |  Before HI1 the delete ran only when the window ended,
 *           |  so a reload cancelled it. That is the bug this closes.
 * ------------------------------------------------------------------
 */

import { notify, useNotify } from '../state/notify';
import { type HeldKind, useHeldDeletes } from './heldDeletes';

/** The Undo window (CX1 §1: "a ten-second Undo"). */
export const DELETE_UNDO_MS = 10_000;

export interface DeleteSpec {
  kind: HeldKind;
  id: string;
  /** Its name, for the toast. */
  title: string;
  /** "Its threads stay in your workspace." Said under the title in the toast. */
  body?: string;
  /** The existing delete. Resolves true when it deleted; it reports its own failure. */
  run: () => Promise<boolean>;
  /** Bring it back from Recently deleted. Resolves true when it is back. */
  restore: () => Promise<boolean>;
  /** The delete went through (Core has it in Recently deleted now). */
  onDone?: () => void;
  /** Undo was pressed and the item is back. */
  onUndone?: () => void;
  /** The delete could not run, and the item is back. */
  onFailed?: () => void;
}

interface Pending {
  timer: ReturnType<typeof setTimeout> | null;
  toast: string | null;
  spec: DeleteSpec;
}

const pending = new Map<string, Pending>();
const keyOf = (kind: HeldKind, id: string) => `${kind}:${id}`;

/** Whether this item is hidden now: being deleted, or inside its Undo window. */
export const isHeld = (kind: HeldKind, id: string): boolean => pending.has(keyOf(kind, id));

/** Delete now, with Undo. The item is hidden at once; Core holds it in Recently deleted. */
export function deleteWithUndo(spec: DeleteSpec, windowMs: number = DELETE_UNDO_MS): void {
  const key = keyOf(spec.kind, spec.id);
  // Deleting what is already held does nothing new.
  if (pending.has(key)) return;
  const entry: Pending = { timer: null, toast: null, spec };
  pending.set(key, entry);
  useHeldDeletes.getState().hold(spec.kind, spec.id);
  void (async () => {
    let done = false;
    try {
      done = await spec.run();
    } catch {
      done = false;
    }
    if (!done) {
      if (pending.get(key) !== entry) return;
      pending.delete(key);
      useHeldDeletes.getState().release(spec.kind, spec.id);
      spec.onFailed?.();
      notify({
        level: 'warn',
        title: `${spec.title} was not deleted`,
        body: 'Nothing was changed and it is back where it was. Check that NVX Ancile is running, then delete it again.',
      });
      return;
    }
    // Core has it. From here a reload changes nothing; Undo is a restore.
    if (pending.get(key) !== entry) return;
    entry.toast = notify({
      level: 'success',
      title: `Deleted ${spec.title}`,
      ...(spec.body && { body: spec.body }),
      ttlMs: windowMs,
      undo: () => void undoDelete(spec.kind, spec.id),
    });
    entry.timer = setTimeout(() => settle(key), windowMs);
    spec.onDone?.();
  })();
}

/** The window is over: the toast goes, the item stays in Recently deleted. */
function settle(key: string): void {
  const p = pending.get(key);
  if (!p) return;
  pending.delete(key);
  if (p.toast) useNotify.getState().dismiss(p.toast);
  useHeldDeletes.getState().release(p.spec.kind, p.spec.id);
}

/** Put it back from Recently deleted. False when it is not inside its window (or the restore failed). */
export async function undoDelete(kind: HeldKind, id: string): Promise<boolean> {
  const key = keyOf(kind, id);
  const p = pending.get(key);
  // Before Core has it (the delete is still running) there is nothing to restore yet.
  if (!p?.toast) return false;
  if (p.timer) clearTimeout(p.timer);
  useNotify.getState().dismiss(p.toast);
  let ok = false;
  try {
    ok = await p.spec.restore();
  } catch {
    ok = false;
  }
  pending.delete(key);
  useHeldDeletes.getState().release(kind, id);
  if (ok) p.spec.onUndone?.();
  else
    notify({
      level: 'warn',
      title: `${p.spec.title} was not brought back`,
      body: 'It is in Recently deleted. Restore it from there.',
    });
  return ok;
}

/** Test only: forget every pending delete without running it. */
export function resetHeldDeletes(): void {
  for (const p of pending.values()) if (p.timer) clearTimeout(p.timer);
  pending.clear();
  useHeldDeletes.setState({ held: { source: [], notebook: [] } });
}
