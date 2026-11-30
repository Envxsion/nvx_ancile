/**
 * ------------------------------------------------------------------
 *  Title    |  Handoff packs: what an engine that takes over starts from
 *  Ref      |  ROADMAP.md CC5 (engine change) · services/core/src/acp/handover.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When a thread moves to an engine that starts a fresh
 *           |  session (another model answered last), the engine is
 *           |  handed a handoff pack built from NVX Ancile's own
 *           |  thread in the place of the thread's summary, and the
 *           |  answer's seam says which pack it was.
 *  How      |  `engineSummary` wraps the summary hook the engine
 *           |  module already calls (acp/live.ts `summaryFor`): it
 *           |  writes the pack (or finds the one that says exactly
 *           |  the same) and answers it as the summary, level `pack`.
 *           |  With nothing to write a pack from, or on any fault, it
 *           |  answers what it always did.
 *  Note     |  No model is called on this path. The pack's text is
 *           |  data for the engine, like the turns beside it.
 *           |  TODO(phase-5): Claude Code starts fresh sessions through
 *           |  engines/claude.ts (its own digest and summary seeding);
 *           |  the same pack in front of that digest, and its seam, need
 *           |  claudecode/live.ts, which is at its line limit.
 * ------------------------------------------------------------------
 */

import type { EngineSummary } from '@nvx/contracts';
import type { HandoffService } from './service';

type Base = (threadId: string, headId: string | null) => Promise<{ level: string; text: string } | null>;

export function engineSummary(
  service: Pick<HandoffService, 'forEngineChange'>,
  base?: Base,
): (threadId: string, headId: string | null) => Promise<EngineSummary | null> {
  return async (threadId, headId) => {
    const made = await service.forEngineChange(threadId).catch(() => null);
    if (made)
      return {
        level: 'pack',
        text: made.text,
        pack: { id: made.pack.id, written_at: made.pack.written_at },
      };
    return base ? base(threadId, headId) : null;
  };
}
