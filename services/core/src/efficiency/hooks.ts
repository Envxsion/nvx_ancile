/**
 * ------------------------------------------------------------------
 *  Title    |  The efficiency layer's hooks on the turn loop
 *  Ref      |  RF1a · conductor/pipeline.ts (ConductorDeps.efficiency)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one seam between the conductor and the efficiency
 *           |  layer: the stuck check on every settled tool result,
 *           |  and lean context when a thread's first epoch opens and
 *           |  when a turn ends.
 *  How      |  Each part is optional; absent, the turn runs as before.
 *           |  Neither part may fail a turn: errors are logged inside
 *           |  and the turn goes on with every tool and no redirect.
 *  Note     |  RF1b hangs compaction epochs and lessons on this seam.
 * ------------------------------------------------------------------
 */

import type { ToolSpec } from '../tools/registry';
import type { LeanForThread } from './lean-context';
import type { StuckStep, StuckStepInput } from './stuck-check';

export interface TurnEfficiency {
  /** RF1b: planned compaction on or off (Settings › Models › Spend and limits). Absent: on. */
  plannedCompaction?: () => Promise<boolean>;
  /** RF1c: earlier turns looked up by snapshot (Settings › Models › Spend and limits). Absent: on. */
  historyRecall?: () => Promise<boolean>;
  stuck?: {
    step(i: StuckStepInput): Promise<StuckStep>;
    end(runId: string): void;
  };
  /** RF1b: a command a finished turn ran, held or failed (efficiency/fact-ledger.ts). */
  facts?: {
    command(q: {
      notebookId: string;
      threadId: string;
      command: string;
      ok: boolean;
      files?: string[];
    }): Promise<boolean>;
  };
  lean?: {
    forNewThread(q: { notebookId: string; threadId: string; specs: ToolSpec[] }): Promise<LeanForThread>;
    foldTurn(q: { notebookId: string; threadId: string; offered: string[]; used: string[] }): Promise<void>;
  };
}
