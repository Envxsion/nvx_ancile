/**
 * ------------------------------------------------------------------
 *  Title    |  Stop everything: the shapes
 *  Ref      |  ROADMAP.md RL1 section 3.5
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What Stop everything counts, what it answers, and the
 *           |  preview the status bar shows before you press it.
 *  How      |  GET /runs/stop-all previews, POST /runs/stop-all stops,
 *           |  POST /automations/resume lets scheduled work run again.
 *  Note     |  Counts and reasons only. No title, notebook or run
 *           |  content, so a private notebook is never named. GPU nodes
 *           |  are listed and never stopped: stopping one loses its state
 *           |  and is a spend decision with its own stop.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { LEDGER_KINDS } from './runs';

/** What Stop everything counts: the run kinds, plus the work that is not a run. */
export const STOP_ALL_KINDS = [...LEDGER_KINDS, 'import', 'embedding', 'terminal'] as const;
export const StopAllKind = z.enum(STOP_ALL_KINDS);
export type StopAllKind = z.infer<typeof StopAllKind>;

export const StopCount = z.object({ kind: StopAllKind, count: z.number().int().nonnegative() });
export type StopCount = z.infer<typeof StopCount>;

/** A GPU node that Stop everything leaves alone. It has its own stop. */
export const StopAllNode = z.object({ id: z.string(), name: z.string(), state: z.string() });
export type StopAllNode = z.infer<typeof StopAllNode>;

/** What Stop everything would stop now. Counts only, so nothing private shows. */
export const StopAllPreview = z.object({
  items: z.array(StopCount),
  /** Your own automations and the quiet jobs that are running this second. */
  automations_running: z.number().int().nonnegative(),
  automations_held: z.boolean(),
  /** Running nodes. Stop everything lists them and never stops them. */
  nodes: z.array(StopAllNode),
  /** False when the Controller could not be asked, so the list may be short. */
  nodes_known: z.boolean(),
});
export type StopAllPreview = z.infer<typeof StopAllPreview>;

/** Something that would not stop, with the reason in words (`run.stop_all_partial`). */
export const StopAllFailure = z.object({
  kind: StopAllKind,
  /** The run id, when it was a run. */
  id: z.string().nullable(),
  reason: z.string(),
});
export type StopAllFailure = z.infer<typeof StopAllFailure>;

export const StopAllResult = z.object({
  stopped: z.array(StopCount),
  failed: z.array(StopAllFailure),
  automations_held: z.boolean(),
  nodes: z.array(StopAllNode),
  took_ms: z.number().int().nonnegative(),
  /** WS2: Your shell is the person's own and is never stopped. True when one was open and left running. */
  your_shell_kept_running: z.boolean().optional(),
});
export type StopAllResult = z.infer<typeof StopAllResult>;

/** POST /automations/resume: scheduled automations run again. */
export const ResumeAutomationsResult = z.object({ automations_held: z.literal(false) });
export type ResumeAutomationsResult = z.infer<typeof ResumeAutomationsResult>;
