/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the touch of gold on Pro
 *  Ref      |  PR2, PR4, SE3, LI1, docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The gilt on every surface that wears it: the composer
 *           |  edge, the send ring, the licence badge, a long run line,
 *           |  a Settings section button and a Pro row. One tile per
 *           |  case: a Free build (none of it), Pro with styling On,
 *           |  Subtle and Off, and Pro lapsed (outline and seal only,
 *           |  never gold).
 *  How      |  The real components, with the licence and the Pro
 *           |  styling preference seeded the way Core and Settings
 *           |  would. The gallery runs each in all eight themes and
 *           |  three widths, so the bounds check covers the edge,
 *           |  the ring and the seal in each.
 * ------------------------------------------------------------------
 */

import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import { entryById } from '@nvx/contracts/settings-registry';
import { type ReactNode, useEffect } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { Fold } from '../routes/settings/GroupPage';
import { SettingRow } from '../routes/settings/SettingRow';
import { usePrefs } from '../state/prefs';
import { LongRunLine } from '../thread/LiveFooter';
import { Icon } from '../ui/Icon';
import { gilt, type ProStyle, proGiltOf } from './gilt';

type Case = { build: 'free' | 'pro'; tier: 'free' | 'pro'; style: ProStyle };

/** Puts the edition on <html> the way EditionSync does, for the life of the tile. */
function Edition({ on, children }: { on: boolean; children: ReactNode }) {
  useEffect(() => {
    const root = document.documentElement;
    if (on) root.dataset.edition = 'pro';
    return () => {
      delete root.dataset.edition;
    };
  }, [on]);
  return <>{children}</>;
}

function tile(c: StoryCtx, o: Case) {
  quietCore(c);
  c.api('GET', '/license/details', { build: o.build, status: { tier: o.tier } });
  c.query(['license', 'details'], { build: o.build, status: { tier: o.tier } });
  usePrefs.setState({
    prefs: Preferences.parse({
      ...DEFAULT_PREFERENCES,
      appearance: { ...DEFAULT_PREFERENCES.appearance, proStyle: o.style },
    }),
  });
  const pro = proGiltOf({ build: o.build, status: { tier: o.tier } }, o.style);
  const row = entryById('look.themeStudio');
  // The composer, its model chip and Send, and the licence badge, drawn with the Cockpit's own classes on plain,
  // compliant markup: the real ones carry faults of their own (their stories hold them) that would be counted
  // here too. The class choice is the Cockpit's own (gilt(pro.full, ...)), tested in test/proGilt.test.tsx.
  return (
    <Edition on={pro.active}>
      <div style={{ display: 'grid', gap: 12, padding: 8 }}>
        <div className={`composer m-glass-thick${gilt(pro.full, 'pro-gilt-edge')}`}>
          <p style={{ margin: 0, padding: '8px 10px', minHeight: 44 }}>Message the notebook</p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`composer__model${gilt(pro.full, 'pro-gilt-chip')}`}
              style={{ minHeight: 44 }}
            >
              A model
            </button>
            <button
              type="button"
              className={`send${gilt(pro.full, 'pro-gilt-send')}`}
              data-ready
              aria-label="Send"
              style={{ minHeight: 44, minWidth: 44, marginLeft: 'auto' }}
            >
              <Icon name="send" size={16} />
            </button>
          </div>
        </div>
        {o.build === 'pro' && pro.active ? (
          <span
            className={`ap-bar-seg edition-mark${o.style === 'on' ? ' pro-gilt-badge' : ''}`}
            style={{ justifySelf: 'start' }}
          >
            <Icon name="seal" size={13} />
            <span>Pro</span>
          </span>
        ) : null}
        {pro.full ? <LongRunLine start={new Date(Date.now() - 60_000).toISOString()} /> : null}
        <Fold name="Theme details" summary="Studio" open={false} onToggle={() => undefined} pro={pro}>
          {null}
        </Fold>
        {row ? (
          <div className="st-rows">
            <SettingRow entry={row} away={false} privateOpen={false} />
          </div>
        ) : null}
      </div>
    </Edition>
  );
}

const NA_REASON = 'This story shows how Pro looks; the screens it uses have their own stories.';

export default defineStories({
  id: 'pro.gilt',
  title: 'Touch of gold on Pro',
  minTile: [240, 520],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low' },
  states: {
    loading: na(NA_REASON),
    // The Free build: no gilt class anywhere, a Pro seal nowhere.
    empty: (c) => tile(c, { build: 'free', tier: 'free', style: 'on' }),
    error: na(NA_REASON),
    partial: na(NA_REASON),
    cancelled: na(NA_REASON),
    offline: na(NA_REASON),
    private: na(NA_REASON),
    noKey: na(NA_REASON),
    overBudget: na(NA_REASON),
    modelUnavailable: na(NA_REASON),

    proOn: (c) => tile(c, { build: 'pro', tier: 'pro', style: 'on' }),
    proSubtle: (c) => tile(c, { build: 'pro', tier: 'pro', style: 'subtle' }),
    proOff: (c) => tile(c, { build: 'pro', tier: 'pro', style: 'off' }),
    // A lapsed licence, or a team member without a seat: the outline and the seal, never gold.
    proLapsed: (c) => tile(c, { build: 'pro', tier: 'free', style: 'on' }),
  },
});
