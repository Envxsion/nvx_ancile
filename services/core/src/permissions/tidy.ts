/**
 * ------------------------------------------------------------------
 *  Title    |  Tidy saved permissions; what a new one would allow
 *  Ref      |  G3 (Free part; spec SB4) · DESIGN.md §5.6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The two checks behind the "Saved permissions" screen:
 *           |  which unused ones Tidy may remove, and what a
 *           |  permission about to be saved would have allowed over
 *           |  the last 30 days.
 *  How      |  tidy() takes the ids the person was shown, asks
 *           |  grantFade() again for each (the list may have changed
 *           |  since), and removes only those still fading, through
 *           |  the store's revokeGrant: the same revoke the single
 *           |  "Revoke" uses, so it stays undoable for the same ten
 *           |  minutes. replay() reads a window of decisions and
 *           |  counts the ones the pattern matches, by what became of
 *           |  them, with the same matchers the gate uses.
 *  Note     |  Both run only behind the paired browser: every /grants
 *           |  route is the Ancile window's alone (http/localAuth.ts).
 *           |  Floors, policies and "never" rules are not touched and
 *           |  never counted as allowed. Decisions keep no arguments,
 *           |  so a replay matches action and resource only. A log
 *           |  past GRANT_REPLAY_MAX_ROWS is sampled evenly and the
 *           |  counts are scaled, and the result says so.
 * ------------------------------------------------------------------
 */

import {
  type Decision,
  GRANT_REPLAY_DAYS,
  GRANT_REPLAY_MAX_ROWS,
  grantFade,
  type ReplayGrantRequest,
  type ReplayGrantResult,
  type TidyGrantsResult,
} from '@nvx/contracts';
import { matchAction, matchResource } from './glob';
import type { PermissionStore } from './store';

const DAY_MS = 86_400_000;

/* ---- Tidy -------------------------------------------------------------------------------- */

export interface TidyDeps {
  store: Pick<PermissionStore, 'listGrants' | 'revokeGrant'>;
  now?: () => number;
  /** How long a revoke can be put back (permissions/routes.ts GRANT_RESTORE_WINDOW_MS). */
  restoreWindowMs: number;
}

export async function tidy(ids: readonly string[], deps: TidyDeps): Promise<TidyGrantsResult> {
  const now = deps.now?.() ?? Date.now();
  const grants = new Map((await deps.store.listGrants()).map((g) => [g.id, g]));
  const revoked: string[] = [];
  const skipped: TidyGrantsResult['skipped'] = [];
  for (const id of new Set(ids)) {
    const g = grants.get(id);
    if (!g) {
      skipped.push({ id, reason: 'not_found' });
      continue;
    }
    const fade = grantFade(g, now);
    if (fade.state === 'kept') {
      skipped.push({ id, reason: fade.reason === 'revoked' ? 'not_found' : fade.reason });
      continue;
    }
    if (fade.state !== 'fading') {
      skipped.push({ id, reason: 'not_fading' });
      continue;
    }
    if (await deps.store.revokeGrant(id)) revoked.push(id);
    else skipped.push({ id, reason: 'not_found' });
  }
  return { revoked, skipped, restore_until: new Date(now + deps.restoreWindowMs).toISOString() };
}

/* ---- Replay ------------------------------------------------------------------------------ */

/** A decision with where it happened, when that is known. */
export interface ReplayRow {
  decision: Pick<Decision, 'principal' | 'action' | 'resource' | 'tier' | 'outcome' | 'policy_id'>;
  threadId: string | null;
  notebookId: string | null;
}

export interface ReplaySample {
  /** Every decision in the window. */
  total: number;
  /** One in `step` of them was read. */
  step: number;
  rows: ReplayRow[];
}

/** The decisions a replay reads: the store's answer for the last 30 days. */
export const replayWindow = (now: number) => new Date(now - GRANT_REPLAY_DAYS * DAY_MS);

const inScope = (req: ReplayGrantRequest, row: ReplayRow): boolean => {
  switch (req.scope) {
    case 'always':
    case 'workspace':
      return true;
    case 'notebook':
      return !!req.notebook_id && row.notebookId === req.notebook_id;
    case 'thread':
      return !!req.thread_id && row.threadId === req.thread_id;
  }
};

export function replay(req: ReplayGrantRequest, sample: ReplaySample, now: number): ReplayGrantResult {
  const counts = {
    already_allowed: 0,
    would_have_allowed: 0,
    you_declined: 0,
    unanswered: 0,
    still_refused: 0,
    still_asks: 0,
  };
  const seen = new Map<
    string,
    { action: string; resource: string; outcome: 'approved' | 'denied' | 'expired'; n: number }
  >();
  let matched = 0;
  for (const { decision: d, ...where } of sample.rows) {
    if (
      d.principal !== req.principal ||
      !matchAction(req.action_pattern, d.action) ||
      !matchResource(req.resource_pattern, d.resource) ||
      !inScope(req, { decision: d, ...where })
    )
      continue;
    matched++;
    // A refusal by policy or by a floor stands whatever is saved: it is counted as still refused.
    if (d.outcome === 'policy_deny') counts.still_refused++;
    else if (d.outcome === 'auto' || d.outcome === 'grant') counts.already_allowed++;
    // Critical actions are asked every time; a saved permission is never used for them.
    else if (d.tier === 'critical') counts.still_asks++;
    else {
      if (d.outcome === 'approved') counts.would_have_allowed++;
      else if (d.outcome === 'denied') counts.you_declined++;
      else counts.unanswered++;
      const key = `${d.outcome}\0${d.action}\0${d.resource}`;
      const e = seen.get(key);
      if (e) e.n++;
      else seen.set(key, { action: d.action, resource: d.resource, outcome: d.outcome, n: 1 });
    }
  }
  const scale = (n: number) => n * sample.step;
  return {
    window_days: GRANT_REPLAY_DAYS,
    from: replayWindow(now).toISOString(),
    total: sample.total,
    examined: sample.rows.length,
    sampled: sample.step > 1,
    basis: 'action_and_resource',
    matched: scale(matched),
    counts: {
      already_allowed: scale(counts.already_allowed),
      would_have_allowed: scale(counts.would_have_allowed),
      you_declined: scale(counts.you_declined),
      unanswered: scale(counts.unanswered),
      still_refused: scale(counts.still_refused),
      still_asks: scale(counts.still_asks),
    },
    examples: [...seen.values()]
      .sort((a, b) => b.n - a.n || a.resource.localeCompare(b.resource))
      .slice(0, 5)
      .map((e) => ({
        action: e.action,
        resource: e.resource,
        outcome: e.outcome as 'approved' | 'denied' | 'expired',
        count: scale(e.n),
      })),
  };
}

/** The step that keeps a window of `total` decisions under the row limit. */
export const sampleStep = (total: number, max = GRANT_REPLAY_MAX_ROWS): number =>
  total <= max ? 1 : Math.ceil(total / max);
