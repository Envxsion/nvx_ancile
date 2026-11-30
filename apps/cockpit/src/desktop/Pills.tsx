/**
 * ------------------------------------------------------------------
 *  Title    |  Status bar: update pill, warming, and following
 *  Ref      |  ROADMAP rows UP1, P6, BA1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A quiet pill when an update is on offer or moving, and
 *           |  a note while the desktop app's other services are
 *           |  still warming up after the window opened. BA1: the
 *           |  version line "following <branch> at <hash>" while the
 *           |  app runs a local checkout, so a followed build is
 *           |  never taken for a release.
 *  How      |  Both read what Core says (the update offer; the
 *           |  desktop state the shell keeps up to date) and render
 *           |  nothing in a browser tab. The pill opens Settings →
 *           |  Desktop, where the buttons are.
 * ------------------------------------------------------------------
 */

import { segmentClass } from '@nvx/aperture';
import { followLine } from '@nvx/contracts';
import { Link } from '@tanstack/react-router';
import { isDesktop } from '../lib/runtime';
import { settingsAt } from '../lib/settingsAt';
import { Icon } from '../ui/Icon';
import { Tip } from '../ui/primitives';
import { offerLine, useDesktopState, useUpdateOffer } from './api';
import { useFollow } from './follow';
import '../styles/follow.css';

export function UpdatePill() {
  const offer = useUpdateOffer().data?.offer;
  if (!isDesktop() || !offer) return null;
  const line = offerLine(offer);
  const pct = Math.round((offer.progress ?? 0) * 100);
  return (
    <Tip label={`${line}. Open update settings`}>
      <Link
        {...settingsAt('computer', 'updateChannel')}
        className={segmentClass({}, 'ap-bar-seg--update')}
        data-state={offer.state}
        aria-label={`Update: ${line}`}
      >
        <Icon name="download" size={13} />
        <span>{offer.state === 'available' ? `Update ${offer.version}` : line}</span>
        <span className="update-pill__bar" aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </span>
      </Link>
    </Tip>
  );
}

/**
 * "following integrate-1125b at 703f9209" while the app runs a local checkout instead of a release (BA1), so
 * nobody mistakes a followed build for one. While the setting is on but the checkout could not be used (the
 * installed version is running, which is easy to miss), "Checkout not followed". Nothing at all otherwise.
 * Either opens the setting.
 */
export function FollowSegment() {
  const follow = useFollow().data;
  const line = followLine(follow?.status);
  if (!isDesktop() || !follow) return null;
  if (line) {
    return (
      <Tip label={`${line}. This is a local checkout, not a release. Open the setting`}>
        <Link
          {...settingsAt('computer', 'followCheckout')}
          className={segmentClass({}, 'ap-bar-seg--follow')}
          data-seg="follow"
          aria-label={`Version: ${line}`}
        >
          <span>{line}</span>
        </Link>
      </Tip>
    );
  }
  if (follow.enabled && follow.status?.mode === 'fallback') {
    const why = follow.status.problem?.title ?? 'The checkout could not be used';
    return (
      <Tip label={`${why}. The installed version is running instead. Open the setting`}>
        <Link
          {...settingsAt('computer', 'followCheckout')}
          className={segmentClass({ tone: 'warn' }, 'ap-bar-seg--follow')}
          data-seg="follow"
          data-state="fallback"
          aria-label="The checkout is not being followed: open the setting"
        >
          <span>Checkout not followed</span>
        </Link>
      </Tip>
    );
  }
  return null;
}

/** "Warming up: sources and search" while the rest of the app starts beside the open window. */
export function WarmingSegment() {
  const warming = useDesktopState().data?.warming ?? [];
  if (!isDesktop() || warming.length === 0) return null;
  return (
    <span className={segmentClass({ static: true }, 'ap-bar-seg--warming')} role="status">
      <Icon name="clock" size={13} />
      <span>Warming up: {warming.join(', ')}</span>
    </span>
  );
}
