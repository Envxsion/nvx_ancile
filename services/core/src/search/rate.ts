/**
 * ------------------------------------------------------------------
 *  Title    |  Polite rates, one gate per engine
 *  Ref      |  WB2 §3 (Rates) · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Never send an engine requests faster than its published
 *           |  limit, or more at once than it allows, whoever asks:
 *           |  fact check, chat, flows and Keystone share these gates.
 *  How      |  Each engine has the earliest time its next request may
 *           |  start and a count of requests in flight. acquire()
 *           |  reserves the next start (now or later), waits for it,
 *           |  and hands back a release. When the wait would pass the
 *           |  caller's deadline it says no at once (the engine is
 *           |  "throttled" for that query) instead of queueing work
 *           |  nobody will wait for: never hammered, never late.
 *  Note     |  A gate keeps no timer at rest; a waiter's timer is the
 *           |  only one, and it ends with the wait.
 * ------------------------------------------------------------------
 */

export interface Clock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const t = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(t);
        reject(signal?.reason);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
};

interface Lane {
  nextAt: number;
  inFlight: number;
  waiting: (() => void)[];
}

export class RateGates {
  private readonly lanes = new Map<string, Lane>();

  constructor(private readonly clock: Clock = realClock) {}

  private lane(id: string): Lane {
    let l = this.lanes.get(id);
    if (!l) {
      l = { nextAt: 0, inFlight: 0, waiting: [] };
      this.lanes.set(id, l);
    }
    return l;
  }

  /**
   * A slot for one request to `id`, or null when it could not start before `deadlineAt`.
   * Call the returned function when the request is done.
   */
  async acquire(
    id: string,
    rate: { minIntervalMs: number; concurrency: number },
    deadlineAt: number,
    signal?: AbortSignal,
  ): Promise<(() => void) | null> {
    const l = this.lane(id);
    while (l.inFlight >= rate.concurrency) {
      const left = deadlineAt - this.clock.now();
      if (left <= 0) return null;
      const woke = await new Promise<boolean>((resolve) => {
        const stop = new AbortController();
        const wake = () => {
          stop.abort();
          resolve(true);
        };
        l.waiting.push(wake);
        const both = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
        void this.clock.sleep(left, both).then(
          () => {
            const i = l.waiting.indexOf(wake);
            if (i >= 0) l.waiting.splice(i, 1);
            resolve(false);
          },
          () => resolve(false),
        );
      });
      if (!woke || signal?.aborted) return null;
    }
    const now = this.clock.now();
    const start = Math.max(now, l.nextAt);
    if (start > deadlineAt) return null;
    l.nextAt = start + rate.minIntervalMs;
    l.inFlight += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      l.inFlight -= 1;
      l.waiting.shift()?.();
    };
    if (start > now)
      try {
        await this.clock.sleep(start - now, signal);
      } catch {
        release();
        return null;
      }
    return release;
  }

  /** The engine asked for a pause (Stack Exchange's `backoff`): nothing starts before then. */
  holdUntil(id: string, at: number): void {
    const l = this.lane(id);
    l.nextAt = Math.max(l.nextAt, at);
  }
}
