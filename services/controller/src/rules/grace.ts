/**
 * ------------------------------------------------------------------
 *  Title    |  Wake grace
 *  Ref      |  roadmap CM3 · contracts WAKE_GRACE_MINUTES
 *  ID       |  controller
 * ------------------------------------------------------------------
 *  Purpose  |  You click "Wake now" and keep typing. The idle rule must
 *           |  not stop the node in that gap: it leaves it alone from
 *           |  the wake until the first request, for at most the grace
 *           |  period (10 minutes by default).
 *  How      |  A start that carries idle_grace_minutes is noted here by
 *           |  node id, with when it was asked. The grace holds while
 *           |  the clock is inside it and no request came after it;
 *           |  the first request ends it, and the rule counts as usual.
 *  Note     |  Held in memory: a Controller restart drops it, and the
 *           |  rule then counts from when the node came up, as before.
 * ------------------------------------------------------------------
 */

export class WakeGrace {
  private readonly byNode = new Map<string, { since: number; until: number }>();

  /** A wake asked at `at`, with `minutes` of grace (0 clears it). */
  set(nodeId: string, minutes: number, at: Date): void {
    if (minutes <= 0) {
      this.byNode.delete(nodeId);
      return;
    }
    this.byNode.set(nodeId, { since: at.getTime(), until: at.getTime() + minutes * 60_000 });
  }

  /** When the grace ends, or null when there is none: run out, or ended by a request. */
  until(nodeId: string, lastActivityAt: Date | null, now: Date): Date | null {
    const g = this.byNode.get(nodeId);
    if (!g) return null;
    if (now.getTime() >= g.until || (lastActivityAt && lastActivityAt.getTime() >= g.since)) {
      this.byNode.delete(nodeId);
      return null;
    }
    return new Date(g.until);
  }
}
