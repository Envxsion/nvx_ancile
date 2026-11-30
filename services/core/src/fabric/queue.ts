/**
 * ------------------------------------------------------------------
 *  Title    |  The queue for plans that allow one request at a time
 *  Ref      |  roadmap FB1, PV2 · PV2.md §5 (Concurrency)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A plan whose terms allow N requests at once gets a queue
 *           |  of N slots: the next call waits its turn instead of
 *           |  failing, and the thread says "Queued for <plan>, 1
 *           |  ahead". A Stop leaves the queue at once.
 *  How      |  SourceQueue is a first-in, first-out semaphore per
 *           |  source. QueuedClient wraps the model client: a model
 *           |  whose source has a limit takes a slot before its stream
 *           |  opens and gives it back when the stream ends, however
 *           |  it ends.
 *  Note     |  The limits come from the source (FabricSource.concurrency),
 *           |  which PV2a fills from each plan's terms (plan-list.ts).
 *           |  Engines over ACP wait in the same queue (acp/live.ts).
 * ------------------------------------------------------------------
 */

import type { ModelConfig, QueueState } from '@nvx/contracts';
import type { ModelClient, ModelRequest, StreamChunk } from '../gateway/types';

interface Waiter {
  resolve: () => void;
  reject: (err: unknown) => void;
}

export class SourceQueue {
  private readonly running = new Map<string, number>();
  private readonly waiting = new Map<string, Waiter[]>();
  private readonly limits = new Map<string, number>();

  /** How many are ahead of a new arrival now: those waiting, plus one when every slot is busy. */
  ahead(source: string, limit: number): number {
    const busy = (this.running.get(source) ?? 0) >= limit;
    return (this.waiting.get(source)?.length ?? 0) + (busy ? 1 : 0);
  }

  /**
   * Take a slot, waiting in line when they are all in use. `onWait` hears how many are ahead once,
   * before waiting. Resolves to the release function; rejects when the signal stops the wait.
   */
  async acquire(
    source: string,
    limit: number,
    signal: AbortSignal,
    onWait?: (ahead: number) => void,
  ): Promise<() => void> {
    this.limits.set(source, limit);
    if (signal.aborted) throw signal.reason ?? new Error('aborted');
    if ((this.running.get(source) ?? 0) < limit && !(this.waiting.get(source)?.length ?? 0)) {
      this.running.set(source, (this.running.get(source) ?? 0) + 1);
      return this.releaser(source);
    }
    onWait?.(this.ahead(source, limit));
    await new Promise<void>((resolve, reject) => {
      const w: Waiter = { resolve, reject };
      const line = this.waiting.get(source) ?? [];
      line.push(w);
      this.waiting.set(source, line);
      const onAbort = () => {
        const l = this.waiting.get(source) ?? [];
        const i = l.indexOf(w);
        if (i >= 0) l.splice(i, 1);
        reject(signal.reason ?? new Error('aborted'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      w.resolve = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
    });
    return this.releaser(source);
  }

  private releaser(source: string): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const next = this.waiting.get(source)?.shift();
      // The slot passes straight to the next in line: the count of running stays the same.
      if (next) next.resolve();
      else this.running.set(source, Math.max(0, (this.running.get(source) ?? 1) - 1));
    };
  }

  states(): QueueState[] {
    return [...this.limits.entries()].map(([source, limit]) => ({
      source,
      limit,
      running: this.running.get(source) ?? 0,
      waiting: this.waiting.get(source)?.length ?? 0,
    }));
  }
}

/** What the queue needs to know of a model: its source, that source's name and its limit (null: none). */
export interface QueuePolicy {
  slotFor(m: ModelConfig): { source: string; name: string; limit: number } | null;
}

/** A model client that keeps each source to its limit of simultaneous requests. */
export class QueuedClient implements ModelClient {
  constructor(
    private readonly inner: ModelClient,
    private readonly queue: SourceQueue,
    private readonly policy: QueuePolicy,
  ) {}

  async *stream(m: ModelConfig, req: ModelRequest, signal: AbortSignal): AsyncIterable<StreamChunk> {
    const slot = this.policy.slotFor(m);
    if (!slot) {
      yield* this.inner.stream(m, req, signal);
      return;
    }
    // Said before the wait, so the thread shows the queue while it waits.
    const ahead = this.queue.ahead(slot.source, slot.limit);
    if (ahead > 0)
      yield {
        type: 'warning',
        code: 'fabric.queued',
        message: `Queued for ${slot.name}, ${ahead} ahead. It allows ${slot.limit === 1 ? 'one request' : `${slot.limit} requests`} at a time.`,
      };
    const release = await this.queue.acquire(slot.source, slot.limit, signal);
    try {
      yield* this.inner.stream(m, req, signal);
    } finally {
      release();
    }
  }
}
