/**
 * ------------------------------------------------------------------
 *  Title    |  The context compiler service
 *  Ref      |  M11 · spec M11 · DESIGN.md §6.5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One object the conductor holds (ConductorDeps.context):
 *           |  it opens a turn's handle (turn.ts), knows which memory
 *           |  file belongs to which section, and serves an answer's
 *           |  receipt.
 *  How      |  Built once at start-up from the receipt store, the
 *           |  memory types in config/memory.yaml, and (optionally)
 *           |  a way to ask whether a handover is waiting on a turn.
 *  Note     |  No setting switches it off: with no compiler in the
 *           |  conductor's deps the packers run as they always did.
 *           |  TODO(phase-5): receipts on Claude Code threads (they do
 *           |  not go through the conductor's packers); parent and
 *           |  child chunks and the weighted hybrid rerank (Knowledge);
 *           |  a setting for the mode; receipts older than 90 days
 *           |  dropped. TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import type { ContextItemState, ContextReceipt } from '@nvx/contracts';
import { sectionMap } from './memory';
import { CrossCache, type CrossWiring } from './retrieve';
import { assembleReceipt, type ReceiptStore } from './store';
import { type TurnContext, type TurnFacts, turnContext } from './turn';

export interface ContextCompilerDeps {
  store: ReceiptStore;
  /** The memory types (path pattern and scope each), to say which section a file is in. */
  types: Record<string, { path: string; scope: string }>;
  /** Is a handover waiting on this turn (HO2c)? Absent or throwing: no. */
  handoff?: (q: { threadId: string; headId: string; runId: string }) => Promise<boolean>;
  /** Notes in these files that the memory service never offered (stale, refuted, superseded). */
  skipped?: (paths: string[]) => { path: string; key: string; state: ContextItemState }[];
  /**
   * AM1: the messages other threads left for this thread, read once for this turn (mail/service.ts take()): the
   * block the compiler puts in front of the question, or '' when none. Absent or throwing: none.
   */
  mail?: (q: { threadId: string; runId: string; userMessageId: string }) => Promise<string>;
  /**
   * RX1: the retrieval planner across every store (retrieval/cross.ts) and how a reader's privacy is read. Absent:
   * the turn searches the sources alone, as before the planner.
   */
  cross?: CrossWiring;
}

export class ContextCompiler {
  readonly sectionOf: (path: string) => import('@nvx/contracts').ContextSection;
  /** RX1: what the stores gave for a user's message, for a few seconds, so each model of a run takes a slice. */
  readonly crossCache = new CrossCache();

  constructor(readonly deps: ContextCompilerDeps) {
    this.sectionOf = sectionMap(deps.types);
  }

  /** The handle for one turn. */
  turn(input: TurnFacts, run: { id: string; traceId: string }): TurnContext {
    return turnContext(this, input, run);
  }

  /** An answer's receipt, or null when none was kept (an answer from before the compiler, or a message that is not one). */
  async receipt(messageId: string): Promise<ContextReceipt | null> {
    const row = await this.deps.store.get(messageId);
    return row ? assembleReceipt(row) : null;
  }
}
