/**
 * ------------------------------------------------------------------
 *  Title    |  The prefix guard: the check before every chat send
 *  Ref      |  ROADMAP.md CA6 (CA6a) · docs/prompt-caching.md (The prefix guard)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Providers cache a request by its exact start. Before a
 *           |  chat request goes out, say whether its start is the
 *           |  bytes the last request on this conversation sent, and,
 *           |  when it is not, which layer moved and why. This is how
 *           |  we know a feature that adds to a request (the context
 *           |  compiler, a handoff pack, a persona, a tool offer) did
 *           |  not break caching.
 *  How      |  The gateway asks `check` once per attempt, with the
 *           |  line the ledger already names (thread, branch, shard,
 *           |  purpose). The request's chunks are hashed by the
 *           |  ledger's `fingerprintOf` and folded into a chain
 *           |  (chain.ts); the chain of the last request on the line
 *           |  is kept here and replaced by this one. The first link
 *           |  that differs names a layer and a reason from the
 *           |  closed list. The answer carries the fingerprint, so the
 *           |  ledger does not hash the request twice, and the break,
 *           |  which the ledger keeps on the call's row.
 *  Note     |  Never blocks, never changes the request and never
 *           |  throws: a request that cannot be hashed, or a listener
 *           |  that fails, leaves the send as it was. Only chat
 *           |  answers on a thread's line are checked: a title, a
 *           |  fact-check or a compaction is its own task with its
 *           |  own messages, and flows have a start of their own
 *           |  (TODO(phase-5)). Kept in memory, bounded, forgotten
 *           |  at a restart: the first request after one is compared
 *           |  with nothing (the ledger's miss reasons still cover
 *           |  it). Only hashes are kept, never text.
 * ------------------------------------------------------------------
 */

import type { CachePrefixBreak, ModelConfig, PrefixBreakDetail } from '@nvx/contracts';
import type { ModelRequest } from '../../gateway/types';
import { type Fingerprint, fingerprintOf } from '../../usage/cache-ledger';
import { chainOf, describeBreak, firstBreak } from './chain';

/** What the guard says about one attempt: the request's fingerprint (so no one hashes it twice) and any break. */
export interface PrefixCheck {
  fingerprint: Fingerprint;
  prefixBreak: PrefixBreakDetail | null;
}

interface Stored {
  fingerprint: Fingerprint;
  chain: string[];
  epochId: string | null;
  modelId: string;
}

export interface PrefixGuardOptions {
  /** Told of each break, once, before the request goes out. A listener that throws is ignored. */
  onBreak?: (b: CachePrefixBreak) => void;
  /** How many conversations are remembered (the oldest is forgotten first). Default 2,000. */
  limit?: number;
  /** The purposes whose requests are checked. Default: chat answers. */
  purposes?: ReadonlySet<string>;
}

const CHAT: ReadonlySet<string> = new Set(['chat']);

export class PrefixGuard {
  private readonly lines = new Map<string, Stored>();
  private readonly limit: number;
  private readonly purposes: ReadonlySet<string>;
  private readonly onBreak: ((b: CachePrefixBreak) => void) | undefined;

  constructor(opts: PrefixGuardOptions = {}) {
    this.limit = Math.max(1, opts.limit ?? 2_000);
    this.purposes = opts.purposes ?? CHAT;
    this.onBreak = opts.onBreak;
  }

  /** Conversations remembered now. */
  get size(): number {
    return this.lines.size;
  }

  /**
   * Compare this request's start with the last one on its line, remember this one, and say what moved.
   * Returns null when the request is not one the guard checks, or cannot be hashed.
   */
  check(model: ModelConfig, req: ModelRequest, line: string, purpose: string): PrefixCheck | null {
    try {
      const threadId = req.cache?.threadId;
      if (!threadId || !this.purposes.has(purpose) || !line.startsWith('t:')) return null;
      const fingerprint = fingerprintOf(model, req);
      const chain = chainOf(fingerprint);
      const epochId = req.cache?.epochId ?? null;
      const before = this.lines.get(line);
      // Newest last, so the oldest is the first key.
      this.lines.delete(line);
      this.lines.set(line, { fingerprint, chain, epochId, modelId: model.id });
      if (this.lines.size > this.limit) {
        const oldest = this.lines.keys().next().value;
        if (oldest !== undefined) this.lines.delete(oldest);
      }
      if (!before) return { fingerprint, prefixBreak: null };
      const at = firstBreak(before.chain, chain);
      if (at === null) return { fingerprint, prefixBreak: null };
      const what = describeBreak(at, before.fingerprint, fingerprint);
      const prefixBreak: PrefixBreakDetail = {
        ...what,
        expected: before.epochId !== epochId || before.modelId !== model.id,
      };
      this.tell({
        ...prefixBreak,
        thread: threadId,
        notebook: req.meta?.notebookId ?? null,
        line,
        model: model.id,
        compared: before.chain.length,
      });
      return { fingerprint, prefixBreak };
    } catch {
      /* the guard must never fail a send */
      return null;
    }
  }

  private tell(b: CachePrefixBreak): void {
    try {
      this.onBreak?.(b);
    } catch {
      /* a listener never fails a send */
    }
  }
}
