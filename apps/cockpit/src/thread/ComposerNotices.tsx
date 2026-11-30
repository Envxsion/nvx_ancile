/**
 * ------------------------------------------------------------------
 *  Title    |  What the composer's track is told
 *  Ref      |  design note: calm thread · thread/track.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one place that lists every notice a thread can
 *           |  have above its message box, and the frame that holds
 *           |  them: the pill row, the one blocker, the Claude Code
 *           |  status line, and the composer itself as the children.
 *  How      |  Each notice keeps its own state and effects and tells
 *           |  the store what it has (thread/trackStore.tsx). This
 *           |  component mounts them, once, and draws nothing for
 *           |  them: ComposerTrack draws the pills over the foot of
 *           |  the thread and TrackBlocker draws the one that stops
 *           |  the turn, in the page, above the box. A thread from
 *           |  Claude Code has its own set; Claude Code's own parts
 *           |  load after the first paint (ROADMAP P1).
 *  Note     |  Before the track there were up to eighteen blocks in
 *           |  a stack here. Adding a notice now means one line in
 *           |  this list and a tier in its TrackItem, never a new
 *           |  place on the page.
 * ------------------------------------------------------------------
 */

import type { ClaudeCodeBinding, ClaudeCodeLiveState } from '@nvx/contracts';
import { type ReactNode, useMemo } from 'react';
import { AutoSlot } from '../auto/AutoCards';
import { LimitNotice, limitOf, NearLimitLine } from '../claudecode/LimitNotice';
import { ClaudeCodeUnavailable, unavailableLine } from '../claudecode/Unavailable';
import { ContextNotice } from '../engines/ContextNotice';
import type { MessageView, ThreadView } from '../lib/types';
import { FitNotice } from '../models/FitNotice';
import { PlanNotice } from '../models/PlanNotice';
import { SwitchCostNotice } from '../models/SwitchCostNotice';
import { lazyHost } from '../ui/lazyHost';
import { BusyNotice } from './BusyNotice';
import { ComposerHints } from './ComposerHints';
import { ComposerTrack, TrackBlocker } from './ComposerTrack';
import { ModelGoneNotice } from './ModelGoneNotice';
import { OtherWindowLine } from './OtherWindowLine';
import { RunAttentionNotice } from './RunAttentionNotice';
import { StartAnywayNotice } from './StartAnywayNotice';
import { createTrackStore, TrackProvider } from './trackStore';

// Claude Code's status line and notices belong to threads from Claude Code only: they load after the first
// paint (preloaded when idle) and are not in the first download (ROADMAP P1).
export const loadCcBar = () => import('../claudecode/LiveBar');
const CcLiveLine = lazyHost(loadCcBar, 'CcLiveLine');
const CcNotices = lazyHost(loadCcBar, 'CcNotices');
// The queued message and the wake line draw only while there is something to say.
const WakeNotice = lazyHost(() => import('../compute/WakeNotice'), 'WakeNotice');
const ModelQueue = lazyHost(() => import('./ModelQueue'), 'ModelQueue');

export function ComposerNotices({
  threadId,
  demo,
  cc,
  ccLive,
  ccOther,
  head,
  lastCcTurn,
  attention,
  fromClaudeCode,
  busy,
  queued,
  onSent,
  onChangePlan,
  onSendQueuedNow,
  onUnqueue,
  children,
}: {
  threadId: string;
  demo: boolean;
  /** The Claude Code session this thread carries on, or null. */
  cc: ClaudeCodeBinding | null;
  ccLive: ClaudeCodeLiveState | undefined;
  /** Another model is answering this Claude Code thread's turn. */
  ccOther: boolean;
  /** The message at the head of the path. */
  head: MessageView | undefined;
  lastCcTurn: MessageView | undefined;
  attention: ThreadView['attention'] | undefined;
  /** null while the thread is loading. */
  fromClaudeCode: boolean | null;
  busy: boolean;
  /** A message waits behind a running answer in a model thread. */
  queued: boolean;
  onSent: () => void;
  onChangePlan: () => void;
  onSendQueuedNow: () => void;
  onUnqueue: () => void;
  /** The composer: it stands in the same column, under the blocker. */
  children: ReactNode;
}) {
  // One store per thread on screen: a notice of the last thread leaves with its own cleanup, never by luck.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new store when the thread changes
  const store = useMemo(createTrackStore, [threadId]);
  return (
    <TrackProvider store={store}>
      <ComposerTrack />
      <div className="thread__measure" data-wide>
        {demo ? null : <BusyNotice threadId={threadId} onSent={onSent} />}
        {demo ? null : <RunAttentionNotice attention={attention} />}
        {demo ? null : <ModelGoneNotice threadId={threadId} />}
        {demo ? null : <StartAnywayNotice threadId={threadId} />}
        {demo || cc ? null : <PlanNotice threadId={threadId} />}
        {cc ? null : <SwitchCostNotice threadId={threadId} />}
        {cc || demo ? null : <FitNotice threadId={threadId} />}
        {cc || demo ? null : <WakeNotice threadId={threadId} />}
        {cc ? <CcNotices threadId={threadId} /> : null}
        {cc ? <LimitNotice threadId={threadId} head={head} onSent={onSent} /> : null}
        {cc && !ccOther ? <ClaudeCodeUnavailable threadId={threadId} live={ccLive} /> : null}
        {cc && !limitOf(head) && !unavailableLine(ccLive) ? <NearLimitLine /> : null}
        <ContextNotice threadId={threadId} />
        <AutoSlot threadId={threadId} onChangePlan={onChangePlan} />
        {demo ? null : (
          <ComposerHints threadId={threadId} headId={head?.id ?? null} fromClaudeCode={fromClaudeCode} />
        )}
        {cc === null && !demo && queued ? (
          <ModelQueue threadId={threadId} busy={busy} onSendNow={onSendQueuedNow} onRemove={onUnqueue} />
        ) : null}
        {demo ? null : <OtherWindowLine threadId={threadId} />}
        <TrackBlocker />
        {cc ? <CcLiveLine threadId={threadId} binding={cc} live={ccLive} last={lastCcTurn} /> : null}
        {children}
      </div>
    </TrackProvider>
  );
}
