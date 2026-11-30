/**
 * ------------------------------------------------------------------
 *  Title    |  The daily Recently deleted pass
 *  Ref      |  docs/notebooks.md (Restoring) · threads/bulk.ts
 *           |  (scheduleTrashPurge, which this replaces)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Remove what is past its 30 days, then bring Recently
 *           |  deleted and earlier source versions under the limits
 *           |  the person chose.
 *  How      |  The first pass runs five minutes after start, then every
 *           |  24 hours. A pass that waited on a run, or failed, tries
 *           |  again in 15 minutes. It is a promise, so it is not an
 *           |  automation anyone can switch off.
 * ------------------------------------------------------------------
 */

import { log } from '../obs/logger';
import type { RecentlyDeleted } from './service';
/** Anything that brings storage under its limits: the history storage control, or the older StoragePolicy. */
export interface Enforcer {
  enforce(): Promise<unknown>;
}

/** One pass. Null: a run was active and nothing was done. */
export async function dailyPass(deps: { trash: RecentlyDeleted; storage?: Enforcer }) {
  const swept = await deps.trash.sweep();
  if (swept === null) return null;
  const limits = deps.storage ? await deps.storage.enforce().catch(() => null) : null;
  return { swept, limits };
}

/** Returns the function that stops it. */
export function scheduleDailyPass(
  deps: { trash: RecentlyDeleted; storage?: Enforcer },
  opts: { firstMs?: number; everyMs?: number; retryMs?: number } = {},
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const pass = async () => {
    let next = opts.everyMs ?? 86_400_000;
    try {
      const r = await dailyPass(deps);
      if (r === null || r.swept.failed.length) next = opts.retryMs ?? 15 * 60_000;
    } catch (error) {
      log.warn(
        { err: error instanceof Error ? error.message : String(error) },
        'recently deleted pass failed',
      );
      next = opts.retryMs ?? 15 * 60_000;
    }
    if (!stopped) {
      timer = setTimeout(() => void pass(), next);
      timer.unref?.();
    }
  };
  timer = setTimeout(() => void pass(), opts.firstMs ?? 5 * 60_000);
  timer.unref?.();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
