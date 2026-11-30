/**
 * ------------------------------------------------------------------
 *  Title    |  Auto mode in a thread
 *  Ref      |  docs/auto-mode.md (Low friction)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything Auto mode needs from you, with as little in
 *           |  the way as possible: a grouped card when several asks
 *           |  share a batch, a compact plan card when a plan waits for
 *           |  your yes, and once approved a slim "Working to your
 *           |  plan" line with progress. A quiet badge marks each call
 *           |  that ran by itself.
 *  How      |  At most one card at a time, above the composer: a batch
 *           |  first (the run is waiting on it), then a plan to
 *           |  approve, else the plan line. Every card collapses. No
 *           |  modals: answers go straight to Core.
 *           |  Batch: POST /approvals/:id (once) per item, or POST
 *           |  /approvals/batch for "Approve all" and "Decline all".
 *           |  Plan: GET /auto/plans/current?thread_id=, refetched on
 *           |  plan.changed; POST /auto/plans/:id/decision.
 *           |  A step outside your approved plan joins the batch card
 *           |  ("1 step outside your plan") with Approve once, Add to
 *           |  plan (POST /auto/plans/:id/steps, then approve once) and
 *           |  Decline. Above the cards, a quiet line says when the
 *           |  reviewer is offline (GET /auto/reviewer, auto.reviewer),
 *           |  once per outage, until you dismiss it.
 *  Note     |  "Change" puts "About the plan: " in the composer: the
 *           |  agent revises its plan from what you write. The plan
 *           |  stays waiting until then.
 * ------------------------------------------------------------------
 */

import { Button, IconButton } from '@nvx/aperture';
import type { AutoPlan, BatchDecisionResult, ReviewerStatus } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { usePermissionPreset } from '../approvals/preset';
import { APPROVE_ONCE, DECLINE } from '../approvals/words';
import { ApiCallError, api } from '../lib/api';
import { keys } from '../lib/data';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { RANK } from '../thread/track';
import { TrackItem } from '../thread/trackStore';
import { Icon } from '../ui/Icon';
import { Tip } from '../ui/primitives';
import {
  autoWhy,
  type Batch,
  type BatchItem,
  batchTitle,
  dismissedOutage,
  dismissOutage,
  openBatch,
  REVIEWER_KEY,
  reviewerOfflineCopy,
  useAuto,
} from './store';

export const AUTO_KEYS = {
  plan: (threadId: string) => ['auto', 'plan', threadId] as const,
};

function failed(error: unknown, what: string): void {
  notify({
    level: 'error',
    title: error instanceof ApiCallError ? error.body.error.title : `${what} didn't reach Core`,
    body:
      error instanceof ApiCallError
        ? error.body.error.hint
        : 'Check that NVX Ancile is running, then try again.',
  });
}

/* ---- The plan ------------------------------------------------------------- */

/** The thread's current plan. Asked only in Auto mode, or once a plan event has arrived. */
export function usePlan(threadId: string) {
  const demo = useUi((s) => s.demo);
  const preset = usePermissionPreset().data;
  const tick = useAuto((s) => s.planTick[threadId] ?? 0);
  useEffect(() => {
    if (tick) void queryClient.invalidateQueries({ queryKey: AUTO_KEYS.plan(threadId) });
  }, [tick, threadId]);
  return useQuery({
    queryKey: AUTO_KEYS.plan(threadId),
    queryFn: () =>
      api
        .get<{ plan: AutoPlan | null }>(`/auto/plans/current?thread_id=${encodeURIComponent(threadId)}`)
        .then((r) => r.plan),
    enabled: !demo && threadId.startsWith('thr_') && (preset === 'auto' || tick > 0),
    staleTime: 30_000,
    retry: false,
  });
}

export async function decidePlan(
  threadId: string,
  plan: AutoPlan,
  decision: 'approve' | 'reject',
): Promise<boolean> {
  try {
    const next = await api.post<AutoPlan>(`/auto/plans/${plan.id}/decision`, { decision });
    queryClient.setQueryData(AUTO_KEYS.plan(threadId), next);
    return true;
  } catch (error) {
    if (error instanceof ApiCallError && error.body.error.code === 'auto.plan_not_pending') {
      void queryClient.invalidateQueries({ queryKey: AUTO_KEYS.plan(threadId) });
      notify({ level: 'info', title: 'This plan was already answered', body: 'Nothing else changed.' });
      return false;
    }
    failed(error, 'Your answer');
    return false;
  }
}

/** How many steps have been used: a step counts once a call that ran under the plan fits its action. */
/** Steps of the plan that ran (their indices, from plan.step_ran). */
export function planProgress(plan: AutoPlan, ran: number[]): number {
  return plan.steps.filter((_, i) => ran.includes(i)).length;
}

function stepTitle(st: AutoPlan['steps'][number]): string {
  return st.note || st.action;
}

function shortResource(r: string): string {
  return r.replace(/^(fs|shell|mcp|http|git):/, '');
}

export function PlanCard({
  threadId,
  plan,
  onChange,
}: {
  threadId: string;
  plan: AutoPlan;
  onChange: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const decide = async (d: 'approve' | 'reject') => {
    setBusy(d);
    await decidePlan(threadId, plan, d);
    setBusy(null);
  };
  return (
    <section className="auto-card" data-kind="plan" aria-label="A plan waits for your answer">
      <button
        type="button"
        className="auto-card__head"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} className="auto-card__chev" />
        <span className="auto-card__title">Approve the plan once</span>
        <span className="auto-card__lede">{plan.summary}</span>
        <span className="auto-card__count" data-num>
          {plan.steps.length} {plan.steps.length === 1 ? 'step' : 'steps'}
        </span>
      </button>
      {open ? (
        <>
          <ol className="auto-card__steps">
            {plan.steps.map((st, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: steps are ordered and may repeat
              <li key={i}>
                <span className="auto-card__n" data-num>
                  {i + 1}
                </span>
                <span className="auto-card__step">
                  <span>{stepTitle(st)}</span>
                  <span className="auto-card__mono" data-mono>
                    {st.action} · {shortResource(st.resource)}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          <p className="auto-card__note mute">
            Calls that fit these steps run without asking. Anything else is still checked.
          </p>
        </>
      ) : null}
      <div className="auto-card__acts">
        <Button type="button" size="sm" disabled={!!busy} onClick={() => void decide('reject')}>
          Decline
        </Button>
        <Button type="button" size="sm" disabled={!!busy} onClick={onChange}>
          Change
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={!!busy}
          onClick={() => void decide('approve')}
        >
          {busy === 'approve' ? 'Approving' : 'Approve plan'}
        </Button>
      </div>
    </section>
  );
}

export function PlanLine({ plan }: { threadId: string; plan: AutoPlan }) {
  const ran = useAuto((s) => s.planRan[plan.id]);
  const [open, setOpen] = useState(false);
  const done = planProgress(plan, ran ?? []);
  const total = plan.steps.length;
  return (
    <div className="plan-line" data-open={open || undefined}>
      <button
        type="button"
        className="plan-line__head"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        aria-label={`Working to your plan: ${plan.summary}. ${done} of ${total} steps. ${open ? 'Hide' : 'Show'} the steps`}
      >
        <Icon name="check" size={12} className="plan-line__icon" />
        <span className="plan-line__title">Working to your plan</span>
        <span className="plan-line__summary">{plan.summary}</span>
        <span className="plan-line__bar" aria-hidden="true">
          <span style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
        </span>
        <span className="plan-line__count" data-num>
          {done} of {total}
        </span>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={11} />
      </button>
      {open ? (
        <ol className="plan-line__steps">
          {plan.steps.map((st, i) => {
            const used = (ran ?? []).includes(i);
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: steps are ordered and may repeat
              <li key={i} data-used={used || undefined}>
                <Icon name={used ? 'check' : 'dot'} size={11} />
                <span>{stepTitle(st)}</span>
                <span className="auto-card__mono" data-mono>
                  {shortResource(st.resource)}
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}

/* ---- The grouped asks ---------------------------------------------------- */

const STATE_WORD: Record<BatchItem['state'], string> = {
  waiting: 'Waiting',
  allowed: 'Approved',
  denied: 'Declined',
  gone: 'Answered',
};

export async function answerItem(item: BatchItem, decision: 'approve' | 'deny'): Promise<void> {
  if (!item.approvalId) return;
  try {
    await api.post(`/approvals/${item.approvalId}`, { decision, scope: 'once' });
    useAuto.getState().settle([item.approvalId], decision === 'approve' ? 'allowed' : 'denied');
  } catch (error) {
    failed(error, 'Your answer');
  }
  void queryClient.invalidateQueries({ queryKey: keys.approvals });
}

/** Add this step to the approved plan, then let this call run once. */
export async function addToPlan(threadId: string, item: BatchItem): Promise<void> {
  if (!item.approvalId || !item.planId || !item.resource) return;
  try {
    await api.post<AutoPlan>(`/auto/plans/${encodeURIComponent(item.planId)}/steps`, {
      action: item.action,
      resource: item.resource,
      note: `Added from a step outside the plan (${item.tool ?? item.action})`,
    });
    void queryClient.invalidateQueries({ queryKey: AUTO_KEYS.plan(threadId) });
  } catch (error) {
    failed(error, 'Adding the step');
    return;
  }
  await answerItem(item, 'approve');
}

export async function answerBatch(batch: Batch, decision: 'approve' | 'deny'): Promise<void> {
  const ids = batch.items.flatMap((i) => (i.state === 'waiting' && i.approvalId ? [i.approvalId] : []));
  if (!ids.length) return;
  try {
    const r = await api.post<BatchDecisionResult>('/approvals/batch', { approval_ids: ids, decision });
    const by = (st: string) => r.items.filter((i) => i.status === st).map((i) => i.approval_id);
    const { settle } = useAuto.getState();
    settle(by('approved'), 'allowed');
    settle(by('denied'), 'denied');
    settle(
      r.items
        .filter((i) => i.status !== 'approved' && i.status !== 'denied' && i.status !== 'pending')
        .map((i) => i.approval_id),
      'gone',
    );
  } catch (error) {
    failed(error, 'Your answer');
  }
  void queryClient.invalidateQueries({ queryKey: keys.approvals });
}

export function BatchCard({ batch: given }: { batch: Batch }) {
  // Read it live: an answer to one ask changes what "Approve all" covers.
  const batch = useAuto((s) => s.batches[given.id]) ?? given;
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const waiting = batch.items.filter((i) => i.state === 'waiting');
  const ready = waiting.some((i) => i.approvalId);
  const all = async (d: 'approve' | 'deny') => {
    setBusy(true);
    await answerBatch(batch, d);
    setBusy(false);
  };
  return (
    <section className="auto-card" data-kind="batch" aria-label="Auto mode needs your answer">
      <button
        type="button"
        className="auto-card__head"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} className="auto-card__chev" />
        <span className="auto-card__title">{batchTitle(waiting)}</span>
        <span className="auto-card__lede">
          {waiting.length && waiting.every((i) => i.outOfPlan)
            ? 'Your approved plan does not cover this'
            : 'Auto mode could not settle these by itself'}
        </span>
      </button>
      {open ? (
        <ul className="auto-card__items">
          {batch.items.map((item, i) => {
            const what = `${item.action}${item.resource ? ` on ${shortResource(item.resource)}` : ''}`;
            return (
              <li key={item.approvalId ?? `${item.action}-${i}`} data-state={item.state}>
                <span className="auto-card__step">
                  <span className="auto-card__mono" data-mono>
                    {item.action}
                    {item.resource ? <span className="mute"> {shortResource(item.resource)}</span> : null}
                  </span>
                  <span className="auto-card__why">
                    {item.outOfPlan ? <span className="auto-card__tag">Outside your plan</span> : null}
                    {item.reason}
                  </span>
                </span>
                {item.state === 'waiting' ? (
                  <span className="auto-card__item-acts">
                    <Button
                      type="button"
                      size="xs"
                      disabled={!item.approvalId || busy}
                      aria-label={`${DECLINE} ${what}`}
                      onClick={() => void answerItem(item, 'deny')}
                    >
                      {DECLINE}
                    </Button>
                    {item.outOfPlan && item.planId && item.resource ? (
                      <Button
                        type="button"
                        size="xs"
                        disabled={!item.approvalId || busy}
                        aria-label={`Add ${what} to the plan and approve it`}
                        onClick={() => {
                          setBusy(true);
                          void addToPlan(batch.threadId, item).finally(() => setBusy(false));
                        }}
                      >
                        Add to plan
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="quiet"
                      size="xs"
                      disabled={!item.approvalId || busy}
                      aria-label={`Approve ${what} once`}
                      onClick={() => void answerItem(item, 'approve')}
                    >
                      {item.outOfPlan ? APPROVE_ONCE : 'Approve'}
                    </Button>
                  </span>
                ) : (
                  <span className="auto-card__state">{STATE_WORD[item.state]}</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="auto-card__acts">
        <span className="auto-card__note mute">Each answer covers this one call. Nothing is remembered.</span>
        <Button type="button" size="sm" disabled={!ready || busy} onClick={() => void all('deny')}>
          {DECLINE} all
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={!ready || busy}
          onClick={() => void all('approve')}
        >
          Approve all
        </Button>
      </div>
    </section>
  );
}

/* ---- Reviewer offline ----------------------------------------------------- */

/** Asked only in Auto mode; the global stream keeps it current. */
export function useReviewerStatus() {
  const demo = useUi((s) => s.demo);
  const preset = usePermissionPreset().data;
  return useQuery({
    queryKey: REVIEWER_KEY,
    queryFn: () => api.get<ReviewerStatus>('/auto/reviewer'),
    enabled: !demo && preset === 'auto',
    staleTime: 60_000,
    retry: false,
  });
}

/** One quiet line while Auto mode decides by its rules alone. Dismissed per outage. */
export function ReviewerOffline({ status }: { status: ReviewerStatus }) {
  const [gone, setGone] = useState(() => dismissedOutage());
  if (status.status !== 'offline' || !status.outage_id || gone === status.outage_id)
    return <TrackItem id="reviewer-offline" n={null} />;
  const { why, fix } = reviewerOfflineCopy(status);
  const id = status.outage_id;
  const body = (
    <div className="reviewer-off" role="status">
      <Icon name="shield" size={12} className="reviewer-off__icon" />
      <span className="reviewer-off__text">
        <strong>Reviewer offline, asking more often.</strong> {why}.
      </span>
      <Link {...fix.at} className="reviewer-off__fix">
        {fix.label}
      </Link>
      <IconButton
        type="button"
        size="sm"
        label="Dismiss the reviewer notice"
        onClick={() => {
          dismissOutage(id);
          setGone(id);
        }}
      >
        <Icon name="close" size={12} />
      </IconButton>
    </div>
  );
  // Auto mode asks more often meanwhile; nothing waits on this: a pill.
  return (
    <TrackItem
      id="reviewer-offline"
      n={{ tier: 'pill', rank: RANK.reviewer, icon: 'shield', label: 'Reviewer offline', tone: 'warn', body }}
    />
  );
}

/* ---- One card at a time -------------------------------------------------- */

export function AutoSlot({ threadId, onChangePlan }: { threadId: string; onChangePlan: () => void }) {
  const batches = useAuto((s) => s.batches);
  const batch = openBatch(batches, threadId);
  const plan = usePlan(threadId).data;
  const reviewer = useReviewerStatus().data;
  const which = batch
    ? 'batch'
    : plan?.status === 'proposed'
      ? 'plan'
      : plan?.status === 'approved'
        ? 'line'
        : null;
  const ran = useAuto((s) => (plan ? s.planRan[plan.id] : undefined));
  // A batch waits on you (the run is stopped on it) and a plan waits for your yes: blockers, one at a time, the
  // batch first. Once approved, the plan is a pill with its progress.
  return (
    <>
      {reviewer ? <ReviewerOffline status={reviewer} /> : null}
      <TrackItem
        id="auto-batch"
        n={
          which === 'batch' && batch
            ? {
                tier: 'blocker',
                rank: RANK.approvals,
                icon: 'shield',
                label: 'Auto mode needs your answer',
                tone: 'warn',
                body: <BatchCard batch={batch} />,
              }
            : null
        }
      />
      <TrackItem
        id="auto-plan"
        n={
          which === 'plan' && plan
            ? {
                tier: 'blocker',
                rank: RANK.planProposed,
                icon: 'logs',
                label: 'A plan waits for your answer',
                tone: 'warn',
                body: <PlanCard threadId={threadId} plan={plan} onChange={onChangePlan} />,
              }
            : null
        }
      />
      <TrackItem
        id="auto-plan-line"
        n={
          which === 'line' && plan
            ? {
                tier: 'pill',
                rank: RANK.planLine,
                icon: 'check',
                label: `Working to your plan: ${planProgress(plan, ran ?? [])} of ${plan.steps.length}`,
                tone: 'calm',
                body: <PlanLine threadId={threadId} plan={plan} />,
              }
            : null
        }
      />
    </>
  );
}

/* ---- The quiet badge ----------------------------------------------------- */

/** "Ran automatically" on a tool step Auto mode let through; the tooltip says who checked it and why. */
export function AutoRanBadge({ callId }: { callId: string }) {
  const mark = useAuto((s) => s.marks[callId]);
  // A command that only reads is a clean action, like a file read: no badge (quiet by default).
  if (!mark || mark.rung === 'allowlist') return null;
  const why = autoWhy(mark);
  return (
    <Tip label={why}>
      <button type="button" className="auto-ran" aria-label={`Ran automatically. ${why}`}>
        <Icon name="sparkle" size={10} />
        Ran automatically
      </button>
    </Tip>
  );
}
