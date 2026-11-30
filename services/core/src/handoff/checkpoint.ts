/**
 * ------------------------------------------------------------------
 *  Title    |  Handoff packs: waiting for a clear checkpoint
 *  Ref      |  ROADMAP.md CC5 · services/core/src/handoff/service.ts (checkpoint)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The task state changes many times in a run. A pack at a
 *           |  checkpoint should be written once the dust settles, not
 *           |  on every change and not while the run is working.
 *  How      |  `touch(thread)` is called on each change. It waits
 *           |  `delayMs` after the last one, then asks whether the
 *           |  thread is busy: if so it waits again (up to `maxTries`
 *           |  times, then lets the thread go until the next change);
 *           |  if not it calls `check`, which decides whether it is a
 *           |  checkpoint at all. Timers are unref'd so they never hold
 *           |  Core open.
 *  Note     |  Nothing here writes anything itself.
 * ------------------------------------------------------------------
 */

export interface CheckpointWatcherDeps {
  check(threadId: string): Promise<unknown>;
  busy(threadId: string): Promise<boolean>;
  /** Quiet time after the last change before looking. Default 4 seconds. */
  delayMs?: number;
  /** How many times to look again while the thread is busy. Default 60 (about four minutes). */
  maxTries?: number;
}

export class CheckpointWatcher {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private stopped = false;

  constructor(private readonly d: CheckpointWatcherDeps) {}

  /** The thread's task state changed. */
  touch(threadId: string): void {
    if (this.stopped) return;
    this.arm(threadId, 0);
  }

  private arm(threadId: string, tries: number): void {
    const old = this.timers.get(threadId);
    if (old) clearTimeout(old);
    const t = setTimeout(() => void this.fire(threadId, tries), this.d.delayMs ?? 4000);
    t.unref?.();
    this.timers.set(threadId, t);
  }

  private async fire(threadId: string, tries: number): Promise<void> {
    this.timers.delete(threadId);
    if (this.stopped) return;
    try {
      if (await this.d.busy(threadId)) {
        if (tries + 1 < (this.d.maxTries ?? 60)) this.arm(threadId, tries + 1);
        return;
      }
      await this.d.check(threadId);
    } catch {
      // A fault here must never reach a run: the next change asks again.
    }
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
