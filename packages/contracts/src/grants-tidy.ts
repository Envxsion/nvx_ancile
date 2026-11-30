/**
 * ------------------------------------------------------------------
 *  Title    |  Saved permissions that fade, and what a new one would allow
 *  Ref      |  G3 (Free part; spec SB4) · DESIGN.md §5.6
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Two helps for keeping saved permissions small. A saved
 *           |  permission nobody has used for 60 days fades in the
 *           |  list and can be tidied away in one step (with Undo).
 *           |  Before one is saved, "What would this have allowed"
 *           |  replays it against the last 30 days of decisions.
 *  How      |  grantFade() is the one rule, used by the Cockpit to
 *           |  fade a row and by Core to check what Tidy is asked to
 *           |  remove. The replay types are the wire shape of
 *           |  POST /grants/replay.
 *  Note     |  Decisions keep the action, the resource and the
 *           |  outcome, and a fingerprint of the arguments, not the
 *           |  arguments. A replay therefore matches on the action
 *           |  and the resource only, and says so. Policies and floors
 *           |  are not saved permissions: they are never listed, never
 *           |  tidied and never shown as weakened. Replaying the same
 *           |  check for policy files and tool presets is Pro.
 * ------------------------------------------------------------------
 */
import { z } from 'zod';
import { type Grant, GrantScope, Principal } from './permissions';

/** A saved permission nobody has used for this many days fades in the list and can be tidied. */
export const GRANT_FADE_DAYS = 60;
/** How far back "What would this have allowed" looks, in days. */
export const GRANT_REPLAY_DAYS = 30;
/** The most decisions a replay reads; a longer log is sampled. */
export const GRANT_REPLAY_MAX_ROWS = 20_000;

export type GrantFade =
  /** Used lately, or younger than the fade time. */
  | { state: 'fresh'; idle_days: number }
  /** Allowing, tracked, and idle for the fade time or longer: shown faded, offered for Tidy. */
  | { state: 'fading'; idle_days: number }
  /** Never fades: a "never" rule (it protects), an expired or revoked one, or one whose use was not tracked. */
  | { state: 'kept'; reason: 'deny' | 'expired' | 'revoked' | 'untracked' };

const DAY_MS = 86_400_000;

/**
 * Whether a saved permission has gone unused long enough to fade. Idle time runs from its last use, or from
 * when it was saved if it was never used (use has been recorded since the first version, so "never used" is
 * a fact, not a gap). A permission whose uses and last use disagree (uses counted, no date) is not tracked,
 * so it is kept: nothing is guessed. A "never" rule is kept too, since removing it would loosen things.
 */
export function grantFade(
  g: Pick<Grant, 'effect' | 'uses' | 'last_used_at' | 'created_at' | 'expires_at' | 'revoked_at'>,
  now: number,
): GrantFade {
  if (g.revoked_at) return { state: 'kept', reason: 'revoked' };
  if (g.effect === 'deny') return { state: 'kept', reason: 'deny' };
  if (g.expires_at && Date.parse(g.expires_at) <= now) return { state: 'kept', reason: 'expired' };
  if (g.uses > 0 && !g.last_used_at) return { state: 'kept', reason: 'untracked' };
  const since = Date.parse(g.last_used_at ?? g.created_at);
  if (!Number.isFinite(since)) return { state: 'kept', reason: 'untracked' };
  const idle_days = Math.max(0, Math.floor((now - since) / DAY_MS));
  return idle_days >= GRANT_FADE_DAYS ? { state: 'fading', idle_days } : { state: 'fresh', idle_days };
}

/** POST /grants/tidy and POST /grants/tidy/undo: the saved permissions the person was shown as fading. */
export const TidyGrantsRequest = z
  .object({ ids: z.array(z.string().min(1).max(100)).min(1).max(200) })
  .strict();
export type TidyGrantsRequest = z.infer<typeof TidyGrantsRequest>;

export const TidyGrantsResult = z.object({
  /** The saved permissions revoked, through the same revoke a single one uses. */
  revoked: z.array(z.string()),
  /** The ones left alone, and why: the list may have changed since it was shown. */
  skipped: z.array(
    z.object({
      id: z.string(),
      reason: z.enum(['not_found', 'not_fading', 'deny', 'expired', 'untracked']),
    }),
  ),
  /** Until when Undo works. */
  restore_until: z.string(),
});
export type TidyGrantsResult = z.infer<typeof TidyGrantsResult>;

export const UndoTidyResult = z.object({ restored: z.array(z.string()), too_late: z.array(z.string()) });
export type UndoTidyResult = z.infer<typeof UndoTidyResult>;

/** POST /grants/replay: a saved permission as it is about to be saved. */
export const ReplayGrantRequest = z
  .object({
    principal: Principal.default('agent:default'),
    action_pattern: z.string().min(1).max(200),
    resource_pattern: z.string().min(1).max(1000),
    scope: GrantScope.default('always'),
    /** The thread or notebook a thread or notebook scope would be for. */
    thread_id: z.string().max(100).nullable().optional(),
    notebook_id: z.string().max(100).nullable().optional(),
  })
  .strict();
export type ReplayGrantRequest = z.infer<typeof ReplayGrantRequest>;

/**
 * What the last 30 days of decisions say about a saved permission. The counts are of decisions that matched
 * its action and resource (`basis`); they are estimated from a sample when the log is large (`sampled`).
 */
export const ReplayGrantResult = z.object({
  window_days: z.number().int(),
  from: z.string(),
  /** Decisions in the window, and how many of them were read. */
  total: z.number().int(),
  examined: z.number().int(),
  sampled: z.boolean(),
  basis: z.literal('action_and_resource'),
  /** Decisions that match the pattern. */
  matched: z.number().int(),
  counts: z.object({
    /** Already allowed without asking: nothing changes for these. */
    already_allowed: z.number().int(),
    /** You were asked and said yes: this would have saved the asking. */
    would_have_allowed: z.number().int(),
    /** You said no: this would now allow them. */
    you_declined: z.number().int(),
    /** Nobody answered in time. */
    unanswered: z.number().int(),
    /** Refused by a policy or a floor: a saved permission never overrides these. */
    still_refused: z.number().int(),
    /** Critical actions: asked every time, whatever is saved. */
    still_asks: z.number().int(),
  }),
  /** The things it would have allowed most often. */
  examples: z.array(
    z.object({
      action: z.string(),
      resource: z.string(),
      outcome: z.enum(['approved', 'denied', 'expired']),
      count: z.number().int(),
    }),
  ),
});
export type ReplayGrantResult = z.infer<typeof ReplayGrantResult>;
