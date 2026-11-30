/**
 * ------------------------------------------------------------------
 *  Title    |  Claude Code: the composer's edge
 *  Ref      |  docs/claude-code.md (Live sessions, Commands)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything a Claude Code thread adds around the
 *           |  composer: one quiet status line (ready, starting,
 *           |  working with the step running now, the model, effort
 *           |  and Claude Code's own context meter and its usage
 *           |  popover), the one notice
 *           |  that needs you (busy elsewhere, signed out, a restart),
 *           |  the messages waiting in Core's queue (CC6: sent while a
 *           |  turn ran, or while a terminal held the session), Open in
 *           |  terminal, the model and effort pickers, and
 *           |  what NVX Ancile does for the "/" commands it handles.
 *  How      |  Live state from useClaudeCodeLive; the step running now
 *           |  from the turn's run (thread/WorkingNow.tsx), as the live
 *           |  state has no steps; choices and notices
 *           |  from the per-thread store (claudecode/store.ts). The
 *           |  pickers are controlled so "/model" and "/effort" can
 *           |  open them.
 *  Note     |  Signal violet is the working dot only. The cost reads
 *           |  "Included in your Claude plan" (usage/planCost.ts), with
 *           |  Claude Code's estimate at API list prices beside it.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, DropdownMenu as DM, IconButton, Popover } from '@nvx/aperture';
import type { ClaudeCodeBinding, ClaudeCodeCommand, ClaudeCodeLiveState } from '@nvx/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useModelGroups } from '../engines/api';
import { ModelMenu } from '../engines/ModelMenu';
import { chooseInClaudeCodeThread } from '../lib/models';
import { useRuns } from '../lib/run';
import { settingsAt } from '../lib/settingsAt';
import type { MessageView } from '../lib/types';
import { notify } from '../state/notify';
import { shortModelName } from '../thread/composerBar';
import { RANK } from '../thread/track';
import { TrackItem } from '../thread/trackStore';
import { nowWords, workingNow } from '../thread/WorkingNow';
import { Icon } from '../ui/Icon';
import { BarLabel, Tip } from '../ui/primitives';
import { ContextGauge, contextTone, contextWords } from '../usage/Meter';
import { PlanLimits } from '../usage/PlanLimits';
import { claudeCodeCostWords, useClaudeBilling } from '../usage/planCost';
import { startClaudeCodeSignIn } from './api';
import { FolderMissingNotice } from './FolderMissing';
import { FolderTrustNotice, wantsTrustCard } from './FolderTrust';
import { CcLeanToggle } from './LeanToggle';
import {
  branchQueued,
  continueAsBranch,
  copyResume,
  liveWords,
  removeQueued,
  retryQueued,
  tokensShort,
  useClaudeCodeLive,
} from './live';
import { type CcNotice, EFFORTS, type Effort, isEffort, patchCc, useCcThread } from './store';
import { folderName } from './ThreadMarker';

export { lastTurn, useCcActions } from './actions';

import '../styles/claudecode.css';
import '../styles/cclive.css';

const EFFORT_WORDS: Record<Effort, string> = {
  low: 'Quick answers, least thinking',
  medium: 'Some thinking',
  high: 'Thinks it through',
  xhigh: 'Thinks harder',
  max: 'The most thinking Claude Code allows',
  auto: 'Claude Code decides',
};

/* ---- Status line ------------------------------------------------------------ */

export function CcLiveLine({
  threadId,
  binding,
  live,
  last,
}: {
  threadId: string;
  binding: ClaudeCodeBinding;
  live: ClaudeCodeLiveState | undefined;
  last: MessageView | undefined;
}) {
  const st = useCcThread(threadId);
  const folder = folderName(live?.cwd ?? binding.cwd);
  const ctx = live?.context ?? null;
  const pct = ctx ? Math.max(0, Math.min(100, ctx.percent)) : null;
  const effort = st.effort ?? (isEffort(live?.effort) ? live.effort : null);
  const model = st.model ?? live?.model ?? null;
  const state =
    live?.folder_missing && !live.no_files
      ? 'missing'
      : live?.locked_elsewhere
        ? 'elsewhere'
        : (live?.state ?? 'idle');
  const at = ctx?.compacts_at ?? null;
  const tone = pct === null ? 'calm' : contextTone(pct, at);
  // What the turn streaming in this thread is running now (its run's events; the live state has no steps).
  const now = useRuns((s) => {
    const t = Object.values(s.turns).find((x) => x.threadId === threadId && !x.done);
    return nowWords(workingNow(t));
  });

  return (
    <div className="cc-live" data-state={state}>
      <span className="cc-live__dot" aria-hidden="true" />
      <span className="cc-live__text" aria-live="polite">
        {liveWords(live, folder)}
      </span>
      {state === 'working' && now ? (
        <span className="cc-live__now" title={now}>
          {now}
        </span>
      ) : null}
      {live?.resume && state !== 'working' ? (
        <button
          type="button"
          className="cc-live__terminal"
          title={`Copy the command that carries this session on in a terminal: ${live.resume.command}`}
          onClick={() => void copyResume(live.resume as NonNullable<typeof live.resume>)}
        >
          <Icon name="terminal" size={11} />
          <span>Open in terminal</span>
        </button>
      ) : null}
      {model || effort ? (
        <span className="cc-live__meta" data-num>
          {[model, effort ? `${effort} effort` : null].filter(Boolean).join(' · ')}
        </span>
      ) : null}
      <Popover.Root open={st.usageOpen} onOpenChange={(o) => patchCc(threadId, { usageOpen: o })}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="cc-live__usage"
            data-tone={tone}
            aria-label={
              pct === null
                ? 'Claude Code usage'
                : `Claude Code's context: ${contextWords(pct, at)}. Show usage`
            }
          >
            {pct === null ? <Icon name="pulse" size={12} /> : <ContextGauge percent={pct} compactsAt={at} />}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="cc-usage" side="top" align="end" sideOffset={8} collisionPadding={12}>
            <UsageBody live={live} last={last} />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

export function UsageBody({
  live,
  last,
}: {
  live: ClaudeCodeLiveState | undefined;
  last: MessageView | undefined;
}) {
  const ctx = live?.context ?? null;
  const cost = last?.usage?.costUsd ?? 0;
  const billed = useClaudeBilling();
  return (
    <div className="cc-usage__body">
      <p className="cc-usage__title">Claude Code usage</p>
      <dl className="cc-usage__facts">
        <dt>Context</dt>
        <dd data-num>
          {ctx ? (
            <>
              <span>{`${tokensShort(ctx.used_tokens)} of ${tokensShort(ctx.max_tokens)} tokens`}</span>
              <span className="cc-usage__note">{contextWords(ctx.percent, ctx.compacts_at ?? null)}</span>
            </>
          ) : (
            'Shown once the session is open'
          )}
        </dd>
        <dt>Last turn</dt>
        <dd data-num>
          {last?.usage ? `${last.usage.tokens.toLocaleString('en-GB')} tokens` : 'No turn yet'}
        </dd>
        {last?.usage ? (
          <>
            <dt>Cost</dt>
            <dd>
              <span>{claudeCodeCostWords(cost, billed)}</span>
              {!billed && cost > 0 ? (
                <span className="cc-usage__note" data-num>
                  {`About $${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)} at API list prices, not a bill`}
                </span>
              ) : null}
            </dd>
          </>
        ) : null}
      </dl>
      <div className="cc-usage__plan">
        <PlanLimits compact />
      </div>
      <p className="cc-usage__foot">
        Claude Code counts its own context and compacts it by itself. Type <code>/compact</code> to do it now.{' '}
        <Link {...settingsAt('models', 'planLimits')} className={buttonClass({ variant: 'link-quiet' })}>
          All usage
        </Link>
      </p>
    </div>
  );
}

/* ---- Pickers ---------------------------------------------------------------- */

export function CcPickers({
  threadId,
  live,
}: {
  threadId: string;
  live: ClaudeCodeLiveState | undefined;
  /** Claude Code's own list; the picker reads the session's models from the same query. */
  commands?: ClaudeCodeCommand[] | undefined;
}) {
  const st = useCcThread(threadId);
  const currentModel = st.model ?? live?.model ?? null;
  const currentEffort: Effort = st.effort ?? (isEffort(live?.effort) ? live.effort : 'auto');
  // One picker for every model: Claude Code's own, then cloud and local (docs/engines.md).
  const groups = useModelGroups(threadId, null);
  const setOpen = (which: 'model' | 'effort') => (o: boolean) =>
    patchCc(threadId, { picker: o ? which : null });
  const label = st.other ? st.other.name : (currentModel ?? 'Default model');
  const otherBadge = st.other
    ? groups.flatMap((g) => g.items).find((i) => i.id === st.other?.id)?.badge
    : undefined;

  return (
    <>
      <ModelMenu
        threadId={threadId}
        groups={groups}
        open={st.picker === 'model'}
        onOpenChange={setOpen('model')}
        onPick={(e) => chooseInClaudeCodeThread(threadId, e)}
        trigger={
          <Tip label={st.other ? `${st.other.name} answers next` : `Model: ${label}`}>
            <button
              type="button"
              className="cc-pick"
              data-other={st.other ? true : undefined}
              aria-label={
                st.other
                  ? `${st.other.name} answers the next message instead of Claude Code. Change model`
                  : `Claude Code model: ${currentModel ?? 'the session default'}. Change model`
              }
            >
              <Icon name="model" size={12} />
              <BarLabel className="cc-pick__label" full={label} short={shortModelName(label)} />
              {otherBadge ? <span className="model-badge model-badge--xs">{otherBadge}</span> : null}
              <Icon name="chevronDown" size={10} className="cc-pick__chev" />
            </button>
          </Tip>
        }
      />
      {st.other ? null : (
        <DM.Root modal={false} open={st.picker === 'effort'} onOpenChange={setOpen('effort')}>
          <DM.Trigger asChild>
            <Tip label={`Effort: ${currentEffort}`}>
              <button
                type="button"
                className="cc-pick"
                aria-label={`Effort: ${currentEffort}. Change effort`}
              >
                <Icon name="zap" size={12} />
                <BarLabel
                  className="cc-pick__label"
                  full={currentEffort === 'auto' ? 'Auto effort' : currentEffort}
                  short={currentEffort === 'auto' ? 'Auto' : currentEffort}
                />
                <Icon name="chevronDown" size={10} className="cc-pick__chev" />
              </button>
            </Tip>
          </DM.Trigger>
          <DM.Portal>
            <DM.Content
              className="cc-pick__menu"
              side="top"
              align="start"
              sideOffset={6}
              collisionPadding={8}
            >
              <DM.Label>Effort for the next message</DM.Label>
              {EFFORTS.map((e) => (
                <DM.Item key={e} onSelect={() => patchCc(threadId, { effort: e })}>
                  {e === currentEffort ? (
                    <Icon name="check" size={14} />
                  ) : (
                    <span className="ap-menu__noicon" />
                  )}
                  <span className="ap-menu__text">
                    {e}
                    <span className="cc-pick__desc">{EFFORT_WORDS[e]}</span>
                  </span>
                </DM.Item>
              ))}
            </DM.Content>
          </DM.Portal>
        </DM.Root>
      )}
      {st.other ? null : <CcLeanToggle threadId={threadId} />}
    </>
  );
}

/* ---- Notices ---------------------------------------------------------------- */

const FIX_WORDS: Record<'signed_out' | 'not_installed' | 'unverified', string> = {
  signed_out: 'Sign in to Claude Code',
  not_installed: 'Open Claude Code settings',
  unverified: 'Open Claude Code settings',
};

export function CcNotices({ threadId }: { threadId: string }) {
  const st = useCcThread(threadId);
  const live = useClaudeCodeLive(threadId).data;
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  // The folder went away: asked before you even send (from the live state), or after a refused send.
  const folder: Extract<CcNotice, { kind: 'folder_missing' }> | null =
    st.notice?.kind === 'folder_missing'
      ? st.notice
      : live?.folder_missing && !live.no_files
        ? { kind: 'folder_missing', cwd: live.cwd, retry: null }
        : null;
  const n = folder ? null : st.notice;
  const close = () => patchCc(threadId, { notice: null });

  const branch = async (notice: Extract<CcNotice, { kind: 'busy' }>) => {
    setBusy(true);
    await continueAsBranch(threadId, notice.retry, { model: st.model, effort: st.effort, other: st.other });
    setBusy(false);
  };

  // Messages waiting for the session: Core's queue, and the one this window holds back while another model answers.
  const waiting = live?.queue ?? [];
  const queuedCount = waiting.length + (st.queued ? 1 : 0);
  const failed = waiting.some((q) => q.error);
  const queue = queuedCount ? (
    <div className="cc-notices">
      {waiting.map((q, i) => (
        <div key={q.id} className="hint-line cc-queued" data-failed={q.error ? true : undefined}>
          <Icon name={q.error ? 'warn' : 'clock'} size={12} className="hint-line__icon" />
          <span className="hint-line__text">
            <strong>{q.error ? q.error.title : i === 0 ? 'Next' : `${i + 1} in line`}</strong> {q.text}
          </span>
          <span className="mute cc-queued__when">
            {q.error
              ? q.error.hint
              : q.waiting_for === 'terminal'
                ? 'Sends when the terminal closes'
                : 'Sends when this turn ends'}
          </span>
          {q.error ? (
            <Button type="button" variant="link" onClick={() => void retryQueued(threadId, q.id)}>
              Try again
            </Button>
          ) : null}
          {q.waiting_for === 'terminal' || q.error ? (
            <Button type="button" variant="link" onClick={() => void branchQueued(threadId, q.id)}>
              Send as a branch now
            </Button>
          ) : null}
          <IconButton
            type="button"
            size="xs"
            className="hint-line__close"
            label="Remove this waiting message"
            onClick={() => void removeQueued(threadId, q.id)}
          >
            <Icon name="close" size={11} />
          </IconButton>
        </div>
      ))}
      {st.queued ? (
        <div className="hint-line cc-queued">
          <Icon name="clock" size={12} className="hint-line__icon" />
          <span className="hint-line__text">
            <strong>Queued</strong> {st.queued.text}
          </span>
          <span className="mute cc-queued__when">Sends when this turn ends</span>
          <IconButton
            type="button"
            size="xs"
            className="hint-line__close"
            label="Remove the queued message"
            onClick={() => patchCc(threadId, { queued: null })}
          >
            <Icon name="close" size={11} />
          </IconButton>
        </div>
      ) : null}
    </div>
  ) : null;

  // A4: the folder's own Claude Code settings wait for a yes; the folder going missing comes first.
  const trust =
    !folder && live?.folder_trust && wantsTrustCard(threadId, live.folder_trust) ? live.folder_trust : null;

  const notice =
    n && n.kind !== 'folder_missing' ? (
      <div className="cc-notice" data-kind={n.kind} role={n.kind === 'recovered' ? 'status' : 'alert'}>
        <Icon
          name={
            n.kind === 'busy'
              ? 'branch'
              : n.kind === 'recovered'
                ? 'regenerate'
                : n.kind === 'unsupported'
                  ? 'terminal'
                  : 'alert'
          }
          size={14}
          className="cc-notice__icon"
        />
        <div className="cc-notice__text">
          {n.kind === 'busy' ? (
            <p>
              This session is open in Claude Code somewhere else. Close it there, or continue here as a
              branch.
            </p>
          ) : n.kind === 'recovered' ? (
            <p>NVX Ancile restarted during this turn; what Claude Code wrote has been brought in.</p>
          ) : n.kind === 'unsupported' ? (
            <p>
              <strong>/{n.name}</strong> works in the Claude Code terminal only. {n.description}
            </p>
          ) : (
            <p>
              <strong>{n.title}</strong> {n.hint}
            </p>
          )}
        </div>
        <div className="cc-notice__acts">
          {n.kind === 'busy' ? (
            <Button type="button" variant="primary" size="sm" disabled={busy} onClick={() => void branch(n)}>
              Continue as a branch
            </Button>
          ) : n.kind === 'signed_out' ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={async () => {
                if (await startClaudeCodeSignIn())
                  notify({
                    level: 'info',
                    title: 'Claude Code sign-in opened in your browser',
                    body: 'Sign in there, then send again.',
                  });
                void navigate(settingsAt('models', 'claudeAccount'));
              }}
            >
              {FIX_WORDS.signed_out}
            </Button>
          ) : n.kind === 'not_installed' || n.kind === 'unverified' ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void navigate(settingsAt('models', 'claudeAccount'))}
            >
              {FIX_WORDS[n.kind]}
            </Button>
          ) : null}
          <IconButton type="button" size="xs" label="Dismiss" onClick={close}>
            <Icon name="close" size={11} />
          </IconButton>
        </div>
      </div>
    ) : null;
  // What was said back to you (it restarted, a slash command is terminal-only) is news, not a stop: a pill.
  // A refused send (open elsewhere, signed out, not installed, an error) waits for you: a blocker.
  const info = !!n && (n.kind === 'recovered' || n.kind === 'unsupported');

  return (
    <>
      <TrackItem
        id="cc-queue"
        n={
          queue
            ? {
                tier: 'pill',
                rank: failed ? RANK.queuedHeld : RANK.queued,
                icon: failed ? 'warn' : 'clock',
                label: failed
                  ? 'A queued message did not send'
                  : queuedCount === 1
                    ? 'Message queued'
                    : `${queuedCount} messages queued`,
                tone: failed ? 'warn' : 'calm',
                ...(queuedCount > 1 && { count: queuedCount }),
                body: queue,
              }
            : null
        }
      />
      <TrackItem
        id="cc-folder"
        n={
          folder
            ? {
                tier: 'blocker',
                rank: RANK.folderMissing,
                icon: 'folder',
                label: 'The folder is missing',
                tone: 'warn',
                body: <FolderMissingNotice threadId={threadId} cwd={folder.cwd} retry={folder.retry} />,
              }
            : null
        }
      />
      <TrackItem
        id="cc-trust"
        n={
          trust
            ? {
                tier: 'blocker',
                rank: RANK.folderTrust,
                icon: 'shield',
                label: 'The folder has its own settings',
                tone: 'warn',
                body: <FolderTrustNotice threadId={threadId} trust={trust} />,
              }
            : null
        }
      />
      <TrackItem
        id="cc-notice"
        n={
          notice && n && n.kind !== 'folder_missing'
            ? {
                tier: info ? 'pill' : 'blocker',
                rank: info ? RANK.ccInfo : RANK.ccNotice,
                icon:
                  n.kind === 'busy'
                    ? 'branch'
                    : n.kind === 'recovered'
                      ? 'regenerate'
                      : n.kind === 'unsupported'
                        ? 'terminal'
                        : 'alert',
                label:
                  n.kind === 'busy'
                    ? 'Open in Claude Code elsewhere'
                    : n.kind === 'recovered'
                      ? 'Restarted during this turn'
                      : n.kind === 'unsupported'
                        ? `/${n.name} is terminal only`
                        : n.title,
                tone: info ? 'calm' : 'warn',
                body: notice,
              }
            : null
        }
      />
    </>
  );
}
