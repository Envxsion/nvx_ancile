/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the fabric's instrument
 *  Ref      |  FB1, PS1 · UR3 contract fabric.instrument · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The status bar's usage segment as the fabric's
 *           |  instrument: healthy, approaching, at your limit, stale,
 *           |  Core away, and the plan-limits segment an older Core
 *           |  still gets.
 *  How      |  The segment reads the query cache, seeded here.
 * ------------------------------------------------------------------
 */

import { segmentClass } from '@nvx/aperture';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { fabricInstrument } from '../contracts/paymentSources';
import { UsageSegment } from '../usage/UsageSegment';
import { FABRIC_KEY } from './api';
import { type FabricVariant, fabricSnapshot } from './fabric.fixtures';

type Ctx = StoryCtx;

function Bar({ c, v, none }: { c: Ctx; v?: FabricVariant; none?: boolean }) {
  if (none)
    c.api(
      'GET',
      '/fabric',
      {
        error: {
          code: 'http.not_found',
          title: 'Not found',
          hint: 'x',
          retryable: false,
          trace_id: 't',
          attempts: [],
          context: {},
        },
      },
      404,
    );
  else {
    const snap = fabricSnapshot(v);
    c.query(FABRIC_KEY, snap);
    c.api('GET', '/fabric', snap);
  }
  c.query(['usage', 'plan-limits'], {
    available: true,
    plan: 'max',
    windows: [
      {
        id: 'five_hour',
        kind: 'session',
        label: null,
        percent: 34,
        resets_at: null,
        status: 'allowed',
        updated_at: '2026-11-07T03:00:00.000Z',
      },
    ],
    updated_at: '2026-11-07T03:00:00.000Z',
    source: 'usage',
    can_refresh: true,
  });
  return (
    <footer className="statusbar" role="contentinfo" aria-label="Status" style={{ position: 'relative' }}>
      {/* The model chip and the context meter come first in the real bar, as here. */}
      <span className={segmentClass({ static: true })}>Claude Sonnet 5.5</span>
      <span className={segmentClass({ static: true })}>Context 41%</span>
      <UsageSegment />
      <span className="ap-bar__spacer" />
    </footer>
  );
}

const instrumentStories = defineStories({
  id: 'fabric.instrument',
  contract: fabricInstrument,
  title: 'Fabric instrument',
  minTile: [440, 48],
  maturity: 'draft',
  meta: { layer: 3, intent: 'monitor', attention: 'low' },
  states: {
    loading: na(
      'The segment keeps its last figure while the fabric is read again; with none yet it shows the plan segment.',
    ),
    empty: na(
      'The fabric always has a source once any model can answer; with none, the segment reads Usage (no-fabric).',
    ),
    error: na(
      'A failed read keeps the last figure; with none, the plan segment shows (no-fabric), as an older Core does.',
    ),
    partial: (c) => <Bar c={c} v={{ week: null }} />,
    cancelled: na('The segment is a link to Spend and limits; there is nothing to cancel.'),
    offline: (c) => <Bar c={c} v={{ stale: true }} />,
    private: na(
      'The instrument shows allowances, never content, so a private notebook changes nothing here.',
    ),
    noKey: (c) => <Bar c={c} none />,
    overBudget: (c) => <Bar c={c} v={{ allOut: true }} />,
    modelUnavailable: (c) => <Bar c={c} v={{ codexSignedOut: true }} />,

    rest: (c) => <Bar c={c} />,
    focus: { render: (c) => <Bar c={c} />, play: [{ do: 'focus', target: '[data-seg="fabric"]' }] },
    stale: (c) => <Bar c={c} v={{ stale: true }} />,
    approaching: (c) => <Bar c={c} v={{ week: 74 }} />,
    atLimit: (c) => <Bar c={c} v={{ allOut: true }} />,
    noFabric: (c) => <Bar c={c} none />,
  },
});

export default instrumentStories;
