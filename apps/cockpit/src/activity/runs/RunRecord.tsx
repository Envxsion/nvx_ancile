/**
 * ------------------------------------------------------------------
 *  Title    |  A run's record header
 *  Ref      |  ROADMAP.md RL1 sections 3.3, 3.4, 6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What one run was, in the order a person asks: how it
 *           |  ended, what it was, where, which models, how long, what
 *           |  it cost and how sure that is; for an automation firing,
 *           |  why it fired and what it did; for compute, each node
 *           |  action and its reason.
 *  How      |  `RunRecordView` is pure (props only), so the gallery
 *           |  draws every case; `RunRecordDialog` wraps it in the
 *           |  same centred sheet as Activity. After a run's step
 *           |  detail is pruned (7 days) the record says "Step detail
 *           |  expired" and offers no trace.
 *  Note     |  Presentation mode hides the notebook's name. No thread
 *           |  text, prompt or answer is ever on this sheet.
 *           |  TODO(phase-5): SE4 owns the full inspector (decisions,
 *           |  trace and logs together); it opens from `onOpenTrace`.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Dialog } from '@nvx/aperture';
import type { RunLedgerRow } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { modelName } from '../../lib/format';
import { Icon } from '../../ui/Icon';
import {
  costWords,
  durationWords,
  isLive,
  kindWords,
  nodeSpendWords,
  outcomeWords,
  statusWords,
  stepDetailExpired,
  stoppedWords,
  toneOf,
  triggerWords,
} from './wording';

/** SC3b: what outside content the run read, in words ("a web page and mail or chat"). */
const TAINT_WORDS: Record<string, string> = {
  web: 'a web page',
  tool: "a tool server's output",
  extension: 'an extension',
  mail: 'mail or chat',
};
export function taintWords(sources: readonly string[]): string {
  const w = sources.map((s) => TAINT_WORDS[s] ?? 'outside content');
  const text = w.length <= 1 ? (w[0] ?? 'outside content') : `${w.slice(0, -1).join(', ')} and ${w.at(-1)}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const ERROR_WORDS: Record<string, string> = {
  'run.vanished': 'Ancile stopped before this run finished.',
  'automation.failed': 'The automation could not finish. Open its card in Automations to see why.',
};

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

const count = (n: number | null) => (n === null ? 'Not recorded' : n.toLocaleString('en-GB'));

export interface RunRecordViewProps {
  row: RunLedgerRow;
  /** Presentation mode: the notebook is not named. */
  presenting: boolean;
  notebookTitle: string | null;
  now: number;
  onOpenTrace?: (traceId: string) => void;
  onShowAnswers?: (parentId: string) => void;
  /** GH1g B19: the quiet control that clears the thread's outside-text mark (the app passes it; the gallery need not). */
  clearTaint?: (threadId: string) => ReactNode;
}

export function RunRecordView({
  row,
  presenting,
  notebookTitle,
  now,
  onOpenTrace,
  onShowAnswers,
  clearTaint,
}: RunRecordViewProps) {
  const cost = costWords(row);
  const tone = toneOf(row);
  const expired = stepDetailExpired(row, now);
  const hasTrace = row.trace_id.replace(/0/g, '') !== '';
  const spend = nodeSpendWords(row);
  const where = row.notebook_id ? (presenting ? 'A notebook' : (notebookTitle ?? 'A notebook')) : null;
  return (
    <div className="rl-rec" data-tone={tone}>
      <div className="rl-rec__top">
        <span
          className="act__state"
          data-text="badge"
          data-state={tone}
          data-attention={statusWords(row) === 'Needs you' || undefined}
        >
          {isLive(row) ? <span className="act__pulse" aria-hidden="true" /> : null}
          {statusWords(row)}
        </span>
        <span className="rl-rec__kind">{kindWords(row.kind)}</span>
        <span className="rl-rec__when mute">
          {when(row.queued_at)}
          {row.active_ms !== null ? ` · ${durationWords(row.active_ms)}` : ''}
        </span>
      </div>

      {row.error_code ? (
        <p className="rl-rec__why" role="note">
          {ERROR_WORDS[row.error_code] ?? `It ended with ${row.error_code}.`}
        </p>
      ) : null}
      {row.stopped_by ? <p className="rl-rec__why">{stoppedWords(row.stopped_by)}.</p> : null}

      <dl className="rl-rec__facts">
        {row.models.length ? (
          <>
            <dt>{row.models.length === 1 ? 'Model' : 'Models'}</dt>
            <dd>{row.models.map((m) => modelName(m)).join(', ')}</dd>
          </>
        ) : null}
        {where ? (
          <>
            <dt>Notebook</dt>
            <dd>{where}</dd>
          </>
        ) : null}
        {row.taint ? (
          <>
            <dt>Read from outside</dt>
            <dd title={`First brought in by ${row.taint.first_action}`}>
              {taintWords(row.taint.sources)}
              {row.taint.carried_from ? ', carried over from earlier work' : ''}. What it sent out asked every
              time.
              {row.thread_id && !isLive(row) ? clearTaint?.(row.thread_id) : null}
            </dd>
          </>
        ) : null}
        {row.automation ? (
          <>
            <dt>Why it ran</dt>
            <dd>{triggerWords(row.automation.trigger)}</dd>
            {row.automation.outcome ? (
              <>
                <dt>What it did</dt>
                <dd>{outcomeWords(row.automation.outcome)}</dd>
              </>
            ) : null}
            <dt>Answers started</dt>
            <dd>
              {row.children ?? 0}
              {row.children && onShowAnswers ? (
                <>
                  {' '}
                  <Button type="button" variant="quiet" size="sm" onClick={() => onShowAnswers(row.run_id)}>
                    Show them
                  </Button>
                </>
              ) : null}
            </dd>
          </>
        ) : null}
        {row.kind !== 'compute' && row.kind !== 'automation' ? (
          <>
            <dt>Tokens</dt>
            <dd data-num>
              {row.input_tokens === null
                ? 'Not recorded'
                : `${count(row.input_tokens)} in, ${count(row.output_tokens)} out${
                    row.cached_tokens ? `, ${count(row.cached_tokens)} cached` : ''
                  }`}
            </dd>
          </>
        ) : null}
        <dt>Cost</dt>
        <dd data-num title={cost.title}>
          {cost.text || 'No charge'}
          {cost.mark === 'estimated' ? (
            <span className="rl-mark" data-text="badge">
              estimated
            </span>
          ) : null}
          {cost.mark === 'plan' ? (
            <span className="rl-mark" data-text="badge">
              covered by your plan
            </span>
          ) : null}
          {cost.mark === 'local' ? (
            <span className="rl-mark" data-text="badge">
              no per-token charge
            </span>
          ) : null}
          {cost.mark === 'not recorded' ? (
            <span className="rl-mark" data-text="badge">
              before cost was recorded
            </span>
          ) : null}
        </dd>
        {spend ? (
          <>
            <dt>Node time</dt>
            <dd data-num>{spend}</dd>
          </>
        ) : null}
        {row.rounds !== null && row.kind !== 'compute' && row.kind !== 'automation' ? (
          <>
            <dt>Steps</dt>
            <dd data-num>
              {row.rounds} {row.rounds === 1 ? 'model call' : 'model calls'}
              {row.tool_calls
                ? `, ${row.tool_calls} ${row.tool_calls === 1 ? 'tool call' : 'tool calls'}`
                : ''}
              {row.approvals ? `, ${row.approvals} ${row.approvals === 1 ? 'approval' : 'approvals'}` : ''}
            </dd>
          </>
        ) : null}
      </dl>

      {row.compute?.length ? (
        <ul className="rl-rec__effects" aria-label="Node actions">
          {row.compute.map((e) => (
            <li key={`${e.at}|${e.action}|${e.node_id ?? ''}`}>
              <span className="rl-rec__act">
                {e.by === 'person' ? 'You' : 'An agent'} asked to {e.action}
                {e.node_name || e.node_id ? ` ${e.node_name ?? e.node_id}` : ''}
                {e.rate_usd_hour !== null ? ` at about $${e.rate_usd_hour.toFixed(2)} an hour` : ''}
              </span>
              {e.reason ? (
                <span className="rl-rec__reason mute" data-text="meta">
                  {e.reason}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {row.kind === 'compute' || row.kind === 'automation' ? null : expired ? (
        <p className="rl-rec__expired mute" role="note">
          Step detail expired. Ancile keeps the steps of a run for 7 days after it ends; this record stays.
        </p>
      ) : hasTrace && onOpenTrace ? (
        <Button
          type="button"
          variant="quiet"
          size="sm"
          className="rl-rec__trace"
          onClick={() => onOpenTrace(row.trace_id)}
        >
          <Icon name="tree" size={13} />
          Open the trace
        </Button>
      ) : null}
    </div>
  );
}

export function RunRecordDialog({
  open,
  onClose,
  ...view
}: { open: boolean; onClose: () => void } & RunRecordViewProps) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="ap-scrim--light" />
        <Dialog.Content bare className="center rl-sheet" aria-describedby={undefined}>
          <header className="center__head">
            <Dialog.Title bare className="center__title">
              Run record
            </Dialog.Title>
            <Dialog.Close
              className={buttonClass({ variant: 'bar', size: 'sm', icon: true })}
              aria-label="Close"
            >
              <Icon name="close" size={14} />
            </Dialog.Close>
          </header>
          <div className="rl-sheet__body">
            <RunRecordView {...view} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
