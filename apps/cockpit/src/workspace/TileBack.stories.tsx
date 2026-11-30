/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the tile's back
 *  Ref      |  PX1 · UR3 (contracts/pxDetails.ts)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares, drawn with the real
 *           |  tiler and the real back: the corner at rest and with
 *           |  focus, the corner held part-way, the back open with its
 *           |  rows, a pane too small for it (a popover), a private
 *           |  notebook, and Core away.
 *  How      |  The real Workspace, store, TileBack and Settings rows,
 *           |  seeded with a layout and a back that is open, held or
 *           |  shut. Surfaces are stand-ins. The held corner is drawn
 *           |  by the same paint the pointer uses (backMotion.ts).
 * ------------------------------------------------------------------
 */

import { useEffect, useRef } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { tileBack as contract } from '../contracts/pxDetails';
import { useConnection } from '../lib/connection';
import { privacy } from '../routes/settings/Settings.fixtures';
import { usePrivateOpen } from '../settings/privateOpen';
import { BACK_MIN, useBack } from './back';
import { paintPeel } from './backMotion';
import { resetWorkspace, useWorkspace } from './store';
import { labelOf } from './surfaces';
import { single, split, VIEW, type WorkspaceLayout } from './tree';
import { Workspace } from './Workspace';

const H = 460;
const THREAD = 'thread:t1';

function Stand({ surface, x }: { surface: string; x: StoryCtx }) {
  return (
    <div className="ws-scroll" data-scrollable>
      <div style={{ padding: 16, display: 'grid', gap: 8, overflowWrap: 'anywhere' }}>
        <strong style={{ fontSize: 'var(--t-body)' }}>
          {surface === VIEW ? x.str.title : labelOf(surface, { thread: () => x.str.title })}
        </strong>
        <p style={{ margin: 0, fontSize: 'var(--t-ui)' }}>{x.str.paragraph}</p>
      </div>
    </div>
  );
}

const two = (ratio = 0.5): WorkspaceLayout => ({
  ...split(single(), VIEW, 'right', THREAD, ratio),
  focus: THREAD,
});

type Back = 'closed' | 'open' | 'held';

function Frame({
  x,
  layout = two(),
  back = 'closed',
  away = false,
  privateNb = false,
  small = false,
}: {
  x: StoryCtx;
  layout?: WorkspaceLayout;
  back?: Back;
  away?: boolean;
  privateNb?: boolean;
  /** Every pane counts as too small for its back, so it opens as a popover whatever size the cell gives. */
  small?: boolean;
}) {
  const seeded = useRef(false);
  if (!seeded.current) {
    seeded.current = true;
    quietCore(x);
    // What the back's rows and its history ask for: nothing yet, and nothing in the shelf.
    const none = { kind: 'deleted', object_id: 'all', items: [], planned: null, unavailable: false };
    x.api('GET', '/history/deleted/all', none);
    x.api('GET', '/trash', { items: [], retention_days: 30, limit_gb: null, unavailable: [] });
    x.api('GET', '/history/thread/t1', { ...none, kind: 'thread', object_id: 't1' });
    x.api('GET', '/settings/changes', { changes: [], next: null });
    // The rows' own reads, as Settings declares them (routes/settings/Settings.fixtures.ts).
    x.api('GET', '/models', { items: [] });
    x.api('GET', '/models/defaults', { effort: null, thinking: false });
    x.api('GET', '/privacy/policy', privacy());
    x.api('GET', '/telemetry', { consent: 'declined', endpoint: true, queued: 0, last_sent_at: null });
    resetWorkspace(layout);
    useBack.getState().close();
    useBack.setState({ min: small ? { w: 99_999, h: 99_999 } : BACK_MIN });
    usePrivateOpen.setState({ open: privateNb, notebookId: null });
    useConnection.setState({ status: away ? 'offline' : 'online' });
  }
  const surface = layout.focus ?? THREAD;
  useEffect(() => {
    if (back === 'open') useBack.getState().open(surface, 'key');
    let frame = 0;
    if (back === 'held') {
      useBack.getState().peek(surface, 'pointer');
      // The layer arrives with its chunk; hold the corner at about 40% of the way once it has.
      let n = 0;
      const tick = () => {
        const el = document.querySelector<HTMLElement>(`[data-corner="${CSS.escape(surface)}"]`);
        const w = el?.closest('.ws')?.clientWidth ?? 600;
        paintPeel(surface, Math.hypot(w / 2, H) * 0.4);
        if (++n < 120) frame = requestAnimationFrame(tick);
      };
      tick();
    }
    return () => {
      cancelAnimationFrame(frame);
      useBack.getState().close();
      useBack.setState({ min: BACK_MIN });
    };
  }, [back, surface]);
  const heads = useWorkspace((s) => s.heads);
  const label = (s: string) => (s === VIEW ? x.str.title : labelOf(s, { thread: () => x.str.title }));
  return (
    <div style={{ position: 'relative', width: '100%', minWidth: 0, height: H }}>
      <div
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          background: heads ? 'var(--chrome)' : 'var(--lift)',
        }}
      >
        <Workspace render={(s) => <Stand surface={s} x={x} />} label={label} />
      </div>
    </div>
  );
}

export default defineStories({
  id: 'workspace.back',
  contract,
  title: 'The tile’s back',
  minTile: [480, 460],
  maturity: 'draft',
  meta: { layer: 3, intent: 'inspect', attention: 'low', variants: ['performance'] },
  states: {
    loading: na('The back reads preferences, which are always present; its history shows its own loading.'),
    empty: na('A back always has its rows; an empty history says so inside the History section.'),
    error: na(
      'A row that cannot save says so in its own line, as in Settings; the back adds no error of its own.',
    ),
    partial: na('The back is drawn whole or not at all.'),
    cancelled: na('Escape or Turn back closes it and changes nothing; the pane is as it was.'),
    offline: (x) => <Frame x={x} back="open" away />,
    private: (x) => <Frame x={x} back="open" privateNb />,
    noKey: na('The back uses no model and no key; the model row shows the thread’s model as Settings does.'),
    overBudget: na('The back spends nothing, so there is no limit for it to be over.'),
    modelUnavailable: na('The model row says when a model cannot answer, as it does in Settings.'),

    rest: (x) => <Frame x={x} />,
    focus: {
      render: (x) => <Frame x={x} />,
      play: [{ do: 'focus', target: '.ws-corner' }],
    },
    dragging: (x) => <Frame x={x} back="held" />,
    open: (x) => <Frame x={x} back="open" />,
    // Every pane counts as under the back's 320 by 260, so the back is a popover from the corner at any cell size.
    smallTile: (x) => <Frame x={x} back="open" small />,
  },
});
