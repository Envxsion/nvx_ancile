/**
 * ------------------------------------------------------------------
 *  Title    |  What feeds the UI signals
 *  Ref      |  UR2 · lib/events.ts (the window stream)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Turn what already happens into signals: Core's events
 *           |  from the window stream, and the Cockpit's own state
 *           |  (agents at work, a private notebook in view).
 *  How      |  feedFromCore() is called by lib/events.ts for every
 *           |  message it takes in; it sends the matching signal, with
 *           |  ids and labels only (never the words in a message).
 *           |  A message that does not match is dropped, never thrown:
 *           |  the screens must not break because a signal did.
 *  Note     |  TODO(phase-6): `spend`, `cache.hit` and the two
 *           |  `factcheck.*` signals are declared and ready to emit;
 *           |  their feeders land with the screens that own them (the
 *           |  usage meter, the answer receipt, the check chip).
 * ------------------------------------------------------------------
 */

import { emit } from './signals';

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** One message from Core, as `{ topic, payload }`: the signal it stands for, if any. */
export function feedFromCore(topic: string, payload: unknown): void {
  const p = (payload ?? {}) as Record<string, unknown>;
  try {
    switch (topic) {
      case 'run.updated': {
        const run = str(p.run_id);
        const status = str(p.status);
        if (run && status) emit('run.updated', { run, status: status as never });
        return;
      }
      case 'approval.requested': {
        const approval = str(p.approval_id);
        const run = str(p.run_id);
        if (approval) emit('approval.requested', { approval, ...(run ? { run } : {}) });
        return;
      }
      case 'approval.resolved': {
        const approval = str(p.approval_id);
        if (approval) emit('approval.answered', { approval, decision: 'resolved' });
        return;
      }
      case 'memory.proposal': {
        const proposal = str(p.proposal_id);
        if (proposal) emit('memory.proposed', { proposal });
        return;
      }
    }
  } catch {
    // A payload that does not match the signal's schema: the screens carry on without it.
  }
}

/** How many agents are working now (live turns), for the bar's merged line and anything that listens. */
export function feedAgentsWorking(count: number): void {
  emit('agents.working', { count });
}

/** A private notebook came into view, or left it. */
export function feedPrivacy(isPrivate: boolean): void {
  emit('privacy', { private: isPrivate });
}
