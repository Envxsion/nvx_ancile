/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Tidy and "What would this have allowed"
 *  Ref      |  G3 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The two small controls G3 adds, on their own: the Tidy
 *           |  button, and the replay link with its answer, at every
 *           |  width, in both worlds, with the long strings the hard
 *           |  data brings.
 *  How      |  The saved permissions table and the approval card are
 *           |  not drawn here: their own controls and their known
 *           |  faults belong to UO1. This story holds only what G3
 *           |  made, so nothing it shows can hide behind a baseline.
 * ------------------------------------------------------------------
 */

import type { Grant } from '@nvx/contracts';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { GrantReplay } from './GrantReplay';
import { fadingGrants, TidyGrants } from './TidyGrants';

const DAY = 86_400_000;

const stale = (c: StoryCtx, id: string, days: number): Grant => ({
  id,
  principal: 'agent:default',
  action_pattern: 'fs.write',
  resource_pattern: c.hard ? c.str.path : `fs:/workspace/${id}/**`,
  effect: 'allow',
  scope: 'always',
  scope_ref: null,
  expires_at: null,
  revoked_at: null,
  uses: 0,
  last_used_at: null,
  created_from_approval_id: null,
  // The gallery's clock is fixed, and grantFade reads the real one: age from the real now.
  created_at: new Date(Date.now() - days * DAY).toISOString(),
});

function tidy(c: StoryCtx) {
  quietCore(c);
  const fading = fadingGrants([stale(c, 'docs', 75), stale(c, 'notes', 120)]);
  return (
    <div className="grants__bar" style={{ padding: 8 }}>
      <TidyGrants fading={fading} />
    </div>
  );
}

function replay(c: StoryCtx) {
  quietCore(c);
  c.api('POST', '/grants/replay', {
    window_days: 30,
    from: c.ago(30 * DAY),
    total: 240,
    examined: 240,
    sampled: false,
    basis: 'action_and_resource',
    matched: 9,
    counts: {
      already_allowed: 2,
      would_have_allowed: 4,
      you_declined: 1,
      unanswered: 0,
      still_refused: 1,
      still_asks: 1,
    },
    examples: [
      {
        action: 'fs.write',
        resource: c.hard ? c.str.path : 'fs:/workspace/docs/a.md',
        outcome: 'approved',
        count: 3,
      },
      {
        action: 'fs.write',
        resource: c.hard ? c.str.url : 'fs:/workspace/docs/secret.md',
        outcome: 'denied',
        count: 1,
      },
    ],
  });
  return (
    <div style={{ padding: 8, maxWidth: 560 }}>
      <GrantReplay action="fs.write" pattern={c.hard ? c.str.path : 'fs:/workspace/docs/**'} scope="always" />
    </div>
  );
}

export default defineStories({
  id: 'approvals.grant-help',
  title: 'Tidy and replay',
  minTile: [240, 500],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: na('Both controls draw from data already loaded; the replay shows a label while it reads.'),
    empty: na('With nothing faded there is no Tidy button, and with nothing to ask there is no replay link.'),
    error: na('A failed replay says so beside its link and offers Try again; a failed Tidy is a notice.'),
    partial: na('A replay is whole or absent.'),
    cancelled: na('Closing the Tidy question changes nothing.'),
    offline: na('A failed replay says so beside its link; a failed Tidy is a notice.'),
    private: na('A private notebook changes what agents may do, not how these controls look.'),
    noKey: na('Permissions do not use a provider key.'),
    overBudget: na('Permissions do not spend.'),
    modelUnavailable: na('Permissions do not call a model.'),

    tidy,
    replayLink: replay,
    replayResult: {
      render: replay,
      play: [{ do: 'click', target: '.grant-replay .ap-btn--link' }],
    },
  },
});
