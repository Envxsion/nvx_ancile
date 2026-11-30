/**
 * ------------------------------------------------------------------
 *  Title    |  Status bar
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  30 px that answer "what is running, what is it
 *           |  costing, does it need me, is it well". Only what has no
 *           |  other home: the model and the context meter live in the
 *           |  composer (one home per fact, CC1), so they are not here.
 *  How      |  Each segment is a button that opens the place you fix
 *           |  it: approvals → the dialog, health → Settings → Health,
 *           |  the branch → the Repo panel. Numbers roll rather than
 *           |  jump. Which segments show is a setting (Settings → Look).
 *           |  At the right, the lamps say in words what is in use now
 *           |  and the clock carries the sky dial, so nothing there is
 *           |  an unlabelled glyph.
 *  Note     |  "Demo data" shows whenever fixtures are on screen, so
 *           |  nobody mistakes the sample notebook for their own.
 * ------------------------------------------------------------------
 */

import { Bar, BarOverflow, type BarOverflowItem, segmentClass } from '@nvx/aperture';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivitySegment, ImportSegment } from '../activity/ActivityPanel';
import { StopEverythingSegment } from '../activity/StopEverything';
import { safeMode, userCssOn } from '../app/userCss';
import { type ComputeNode, useComputeStatus, useNodes } from '../compute/data';
import { FollowSegment, UpdatePill, WarmingSegment } from '../desktop/Pills';
import { live as demoLive } from '../fixtures/demoLive';
import { RosterSegment } from '../fleet/Roster';
import { tourEvent } from '../help/tourEvent';
import { useConnection } from '../lib/connection';
import { useApprovals, useSystemHealth } from '../lib/data';
import { usd } from '../lib/format';
import { settingsAt } from '../lib/settingsAt';
import { SkyDial } from '../light/Dial';
import { useLightTarget } from '../light/targets';
import { barTarget } from '../menus/bindings/more';
import { useObjectMenu } from '../menus/useObjectMenu';
import { EditionMark } from '../pro/edition';
import { RepoSegment } from '../repos/RepoSegment';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { Ticker } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { StatusDot, Tip } from '../ui/primitives';
import { UsageSegment } from '../usage/UsageSegment';
import { WorkspaceCards, WorkspaceNote } from '../workspace/BarCards';
import { AttentionSegment } from './AttentionSegment';
import { GuardSegment } from './GuardSegment';
import { Lamps } from './Lamps';

/** The node to show: one that is running (or waking), the dearest first; else none. */
export function shownNode(nodes: ComputeNode[] | undefined): ComputeNode | null {
  const up = (nodes ?? []).filter((n) => n.observed_state === 'running' || n.observed_state === 'starting');
  up.sort(
    (a, b) =>
      Number(b.observed_state === 'running') - Number(a.observed_state === 'running') ||
      b.hourly_rate - a.hourly_rate,
  );
  return up[0] ?? null;
}

/** The GPU node segment: the demo's sample node, or a real running node, or nothing. */
function NodeSegment({ demo }: { demo: boolean }) {
  const status = useComputeStatus();
  const ready = !demo && !!status.data?.configured && !!status.data.reachable;
  const nodes = useNodes(ready);
  const real = ready ? shownNode(nodes.data) : null;
  const node = demo
    ? demoLive.node
    : real
      ? {
          name: real.name,
          state: real.observed_state === 'running' ? 'running' : 'waking',
          rate: real.hourly_rate,
        }
      : null;
  if (!node) return null;
  return (
    <Link
      {...settingsAt('models', 'nodes')}
      className={segmentClass()}
      data-seg="node"
      aria-label={`GPU node ${node.name}: ${node.state === 'running' ? 'running' : 'starting'}, ${usd(node.rate)} an hour`}
    >
      <StatusDot status={node.state === 'running' ? 'ok' : node.state === 'error' ? 'down' : 'idle'} />
      <span>{node.name}</span>
      <span data-num className="mute">
        {usd(node.rate)}/h
      </span>
    </Link>
  );
}

/** The status bar's clock: HH:MM, so it is redrawn when the minute changes and not before. */
export function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      timer = setTimeout(
        () => {
          setNow(new Date());
          arm();
        },
        60_000 - (Date.now() % 60_000) + 20,
      );
    };
    arm();
    return () => clearTimeout(timer);
  }, []);
  return (
    <span className={segmentClass({ static: true })} data-seg="clock" data-num>
      {now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
    </span>
  );
}

/**
 * "Custom CSS on" while this device's own CSS is in force, so a look that
 * comes from it is never mistaken for NVX Ancile's. Opens where it is set.
 */
export function CustomCssChip() {
  const css = usePrefs((s) => s.prefs.advanced.css);
  const consent = usePrefs((s) => s.cssConsent);
  if (!userCssOn({ css, consent, safe: safeMode() })) return null;
  return (
    <Tip label="Your own CSS is applied on this device">
      <Link to="/settings/$group" params={{ group: 'advanced' }} className={segmentClass({}, 'status-css')}>
        <Icon name="paint" size={13} />
        <span>Custom CSS on</span>
      </Link>
    </Tip>
  );
}

export function StatusBar() {
  const barRef = useLightTarget('bar');
  const navigate = useNavigate();
  // The bar's one menu (menus/).
  const menu = useObjectMenu(() =>
    barTarget({
      openSettings: () => void navigate({ to: '/settings/$group', params: { group: 'look' } }),
    }),
  );
  const demo = useUi((s) => s.demo);
  const setApproval = useUi((s) => s.setApproval);
  const show = usePrefs((s) => s.prefs.layout.status);
  const offline = useConnection((s) => s.status === 'offline');
  const approvals = useApprovals().data?.length ?? 0;
  const healthQuery = useSystemHealth();
  const health = offline
    ? { status: 'down' as const, summary: 'Core is not answering' }
    : (healthQuery.data ?? { status: 'ok' as const, summary: 'Checking' });

  // In order of importance: the last fold first. A segment with nothing to say draws nothing and is skipped.
  const readings = useMemo<BarOverflowItem[]>(
    () => [
      // BA1: first, because it is the one that stops a followed build being taken for a release; it draws
      // nothing unless the desktop app is running a local checkout.
      ...(demo
        ? []
        : [
            {
              id: 'follow',
              node: <FollowSegment />,
              label: 'Following a checkout',
              onSelect: () => void navigate({ ...settingsAt('computer', 'followCheckout') }),
            },
          ]),
      ...(show.usage && !demo
        ? [
            {
              id: 'usage',
              node: <UsageSegment />,
              label: 'Usage and limits',
              onSelect: () => void navigate({ ...settingsAt('models', 'planLimits') }),
            },
          ]
        : []),
      ...(demo
        ? []
        : [
            {
              id: 'repo',
              node: <RepoSegment />,
              label: 'Repository',
              onSelect: () => useUi.getState().openDrawer('repo'),
            },
          ]),
      ...(show.node
        ? [
            {
              id: 'node',
              node: <NodeSegment demo={demo} />,
              label: 'GPU node',
              onSelect: () => void navigate({ ...settingsAt('models', 'nodes') }),
            },
          ]
        : []),
      // AB1: the plans you use and what is left of each; folds first, and draws nothing when no plan is in use.
      ...(show.usage && !demo
        ? [
            {
              id: 'roster',
              node: <RosterSegment />,
              label: 'Plans you use',
              onSelect: () => void navigate({ ...settingsAt('models', 'planLimits') }),
            },
          ]
        : []),
    ],
    [show.usage, show.node, demo, navigate],
  );

  return (
    <Bar as="footer" form="status" label="Status" ref={barRef} className="statusbar" {...menu.bind}>
      {/* The readings fold into a More menu, last first, when the bar runs short of room (UO1f). */}
      <BarOverflow items={readings} moreLabel="More status" />

      {/* WS4: panes folded into the bar, only while there are any. */}
      <WorkspaceCards />
      <WorkspaceNote />

      {demo ? null : <ImportSegment />}

      <WarmingSegment />

      <UpdatePill />

      {/* C2: only while this computer is short of memory or disk, or has stray processes. */}
      {demo ? null : <GuardSegment />}

      <AttentionSegment />
      <ActivitySegment />
      <StopEverythingSegment />

      {demo ? (
        <span
          className={segmentClass({ static: true }, 'status-demo')}
          title="Sample data: NVX Ancile has not reached Core from this browser yet."
        >
          Demo data
        </span>
      ) : null}

      {approvals > 0 && show.approvals ? (
        <button
          type="button"
          className={segmentClass({ tone: 'attention' })}
          data-tour="approvals"
          onClick={() => {
            setApproval(true);
            tourEvent('approval-opened');
          }}
        >
          <Icon name="shield" size={13} />
          <Ticker value={approvals} />
          <span>{approvals === 1 ? 'approval waiting' : 'approvals waiting'}</span>
        </button>
      ) : null}

      <CustomCssChip />

      <EditionMark />

      {show.health ? (
        <Link
          {...settingsAt('health')}
          className={segmentClass()}
          aria-label={`System health: ${health.summary}`}
          data-health={health.status}
        >
          <StatusDot status={health.status} />
          <span>{health.summary}</span>
        </Link>
      ) : null}

      {/* PX1: lit lamps only (an agent, a cloud model, the network, a microphone or camera, a private notebook).
          Not part of the clock's setting: a microphone in use is never something to hide. CC1: each says
          its word, so none is a glyph to guess at. */}
      <Lamps words />

      {/* CC1: the sky dial is part of the time, one segment with one tooltip, never a glyph of its own. */}
      {show.clock ? (
        <span className="status-time" title="The time. The small dial shows where the sun or moon is.">
          <SkyDial />
          <Clock />
        </span>
      ) : null}
    </Bar>
  );
}
