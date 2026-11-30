/**
 * ------------------------------------------------------------------
 *  Title    |  Saver: back off when the model keeps opening folds
 *  Ref      |  TX1 (spec TX1a)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A fold that hides what the model needs costs more than
 *           |  it saves: the model opens the full output, again and
 *           |  again. When that happens three times for one tool in
 *           |  one turn, folding is off for that tool in that thread,
 *           |  and the person is told once.
 *  How      |  The fetch tool reports each open (`open`). The tool loop
 *           |  asks `isOff` before it folds and `takeNotice` for the
 *           |  one-time warning.
 *  Note     |  Kept in memory: a restart gives folding another try,
 *           |  which is the safe direction.
 * ------------------------------------------------------------------
 */

/** Opens of one tool's stored output in one turn that switch folding off for that tool. */
export const OPENS_TO_BACK_OFF = 3;

export class FoldBackoff {
  private readonly opens = new Map<string, number>();
  private readonly off = new Set<string>();
  private readonly told = new Set<string>();

  private static key(threadId: string, tool: string) {
    return `${threadId}\n${tool}`;
  }

  /** Count one open of a stored output. True when this open switched folding off. */
  open(threadId: string | null, tool: string, runId: string): boolean {
    if (!threadId) return false;
    const k = `${FoldBackoff.key(threadId, tool)}\n${runId}`;
    const n = (this.opens.get(k) ?? 0) + 1;
    this.opens.set(k, n);
    if (n < OPENS_TO_BACK_OFF || this.off.has(FoldBackoff.key(threadId, tool))) return false;
    this.off.add(FoldBackoff.key(threadId, tool));
    return true;
  }

  isOff(threadId: string | null, tool: string): boolean {
    return !!threadId && this.off.has(FoldBackoff.key(threadId, tool));
  }

  /** True once per thread and tool after folding went off: the caller says so. */
  takeNotice(threadId: string | null, tool: string): boolean {
    if (!threadId || !this.isOff(threadId, tool)) return false;
    const k = FoldBackoff.key(threadId, tool);
    if (this.told.has(k)) return false;
    this.told.add(k);
    return true;
  }

  /** A thread that is gone takes its counts with it. */
  forget(threadId: string): void {
    for (const m of [this.opens, this.off, this.told] as const)
      for (const k of [...(m instanceof Map ? m.keys() : m)]) if (k.startsWith(`${threadId}\n`)) m.delete(k);
  }
}
