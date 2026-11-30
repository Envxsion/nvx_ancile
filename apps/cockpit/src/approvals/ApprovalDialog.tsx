/**
 * ------------------------------------------------------------------
 *  Title    |  Approval dialog
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The agent is paused and waiting on you. Say exactly
 *           |  what it wants to do, and let one answer cover the
 *           |  similar requests that will follow (DESIGN.md §5).
 *  How      |  The first view is one plain sentence (what will happen,
 *           |  in words) and two buttons, Decline and Approve once
 *           |  (QU1). Behind folds: "Show the call" (thread, tool,
 *           |  action, target and the raw arguments, and the tool's own
 *           |  editor for a call whose arguments may change, then
 *           |  "Approve once with changes"), "Remember this" (how wide
 *           |  the permission is, how long it lasts, a pattern of my own
 *           |  with a live check, what it would have allowed; Balanced
 *           |  also has "Approve similar" here), and the other requests
 *           |  waiting in the thread. Critical: no remember option at
 *           |  all; the button says "Approve once" because that is all
 *           |  it can do. Core decides again on a changed call; a
 *           |  refusal shows here and the dialog stays open. A remembered
 *           |  answer settles the others it covers (Core decides each
 *           |  again), and the dialog moves on to the next one left.
 *           |  When this is not the plain first question (the call
 *           |  changed after an earlier answer, the earlier answer ran
 *           |  out, or an earlier try of the same call ran), Core says
 *           |  so in one line under the request (note).
 *           |  Keys: A approves and D declines, just this once; Escape
 *           |  is "Decide later" and leaves the request waiting.
 *  Note     |  The answer goes to POST /approvals/:id; the run picks
 *           |  up in the thread at once. Core enforces the same rules
 *           |  (a critical approval cannot be remembered, a pattern
 *           |  must cover what was asked), so the dialog only guides.
 *           |  It renders in the protected layer (app/protected.ts):
 *           |  custom CSS is off while it is open, and its answers
 *           |  wait until a visibility check finds it uncovered.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Dialog } from '@nvx/aperture';
import type { Approval } from '@nvx/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { type CSSProperties, lazy, Suspense, useRef, useState } from 'react';
import { protectedLayer, useProtect, useVisibilityCheck } from '../app/protected';
import { useBinding, useLayer } from '../keys/dispatch';
import { ApiCallError, api } from '../lib/api';
import { keys, useApprovals, useNotebooks, useThreads } from '../lib/data';
import { toPendingApproval } from '../lib/mappers';
import { queryClient } from '../lib/query';
import type { PendingApproval } from '../lib/types';
import { approvalTarget } from '../menus/bindings/approval';
import { useObjectMenu } from '../menus/useObjectMenu';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';
import { TierBadge } from '../ui/primitives';
import { CallFacts, CallPreview } from './ApprovalCall';
import { Fold } from './ApprovalFold';
import { ApprovalQueue } from './ApprovalQueue';
import { ApprovalRemember, SCOPES } from './ApprovalRemember';
import { ArgsEditor, sameArgs } from './EditArgs';
import { usePermissionPreset } from './preset';
import { SIMILAR_WHERE, SimilarButton, SimilarLine } from './SimilarChoice';
import { useHold } from './useHold';
import { APPROVE_ONCE, COVERED_WORDS, DECLINE, SHOW_THE_CALL } from './words';

/** SC4: what the need-to-know check found, a lazy chunk (only drawn when it asked). */
const NeedToKnowAsk = lazy(() =>
  import('../safety/NeedToKnowCard').then((m) => ({ default: m.NeedToKnowAsk })),
);
const NeedToKnowLoading = lazy(() =>
  import('../safety/NeedToKnowCard').then((m) => ({ default: m.NeedToKnowLoading })),
);

/**
 * The requests still waiting, read fresh from Core (a saved answer may have
 * settled some). In the demo, the cached list less the ones just answered.
 */
async function freshPending(demo: boolean, answered: string[]): Promise<PendingApproval[]> {
  if (demo) {
    const cached = queryClient.getQueryData<PendingApproval[]>(keys.approvals) ?? [];
    return cached.filter((a) => !answered.includes(a.id));
  }
  return (await api.get<{ items: Approval[] }>('/approvals')).items.map(toPendingApproval);
}

const errorText = (error: unknown) => ({
  title: error instanceof ApiCallError ? error.body.error.title : 'Your answer did not reach Core',
  body:
    error instanceof ApiCallError
      ? error.body.error.hint
      : 'Check that NVX Ancile is running, then answer again.',
});

export function ApprovalDialog({ approval }: { approval: PendingApproval }) {
  const open = useUi((s) => s.approvalOpen);
  const setOpen = useUi((s) => s.setApproval);
  const setMark = useUi((s) => s.setMark);
  const demo = useUi((s) => s.demo);
  const critical = approval.tier === 'critical';
  const threads = useThreads();
  const notebooks = useNotebooks();
  const thread = threads.data?.find((t) => t.id === approval.threadId);
  const notebookId = thread?.notebookId ?? null;
  const notebookTitle = notebooks.data?.find((n) => n.id === notebookId)?.title;
  // Careful remembers an answer for the thread at most (Core refuses wider).
  // R1: the call's own tier when Core says it (a thread set to Manual in a Balanced install); else the preset.
  const presetNow = usePermissionPreset().data;
  const careful = approval.autonomy ? approval.autonomy.tier === 'manual' : presetNow === 'careful';
  const scopes = SCOPES.filter((s) =>
    s.id === 'notebook'
      ? !!notebookId && !careful
      : s.id === 'thread'
        ? !!approval.threadId
        : s.id === 'always'
          ? !careful
          : true,
  );
  const [busy, setBusy] = useState(false);
  const [pattern, setPattern] = useState(approval.suggestions[0] ?? approval.resource);
  const [custom, setCustom] = useState(false);
  const [scope, setScope] = useState<(typeof SCOPES)[number]['id']>('once');
  const [ttl, setTtl] = useState('0');
  // Edit before approving: the changed arguments, and whether they parse.
  const editable = !!approval.argsEditable && !demo;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<unknown>(approval.args);
  const [draftValid, setDraftValid] = useState(true);
  const [refusal, setRefusal] = useState<{ title: string; hint: string } | null>(null);
  // QU1: the first view is one sentence and two buttons; these three open what is behind them.
  const [callOpen, setCallOpen] = useState(false);
  const [rememberOpen, setRememberOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const changed = editing && draftValid && !sameArgs(draft, approval.args);
  const remembering = !critical && !editing && scope !== 'once';
  // Everything else waiting in this thread (or, outside a thread, everywhere).
  const others = (useApprovals().data ?? []).filter(
    (a) => a.id !== approval.id && (a.threadId ?? null) === (approval.threadId ?? null),
  );
  const waitingCount = others.length + 1;
  const allowable = [approval, ...others].filter((a) => a.tier !== 'critical').length;
  useLayer(open);
  useProtect(open);
  const contentRef = useRef<HTMLDivElement>(null);
  const visible = useVisibilityCheck(contentRef, open);
  // Nothing can be answered that cannot be seen.
  const blocked = busy || !visible;
  // Focus goes back where it was when the dialog opened, not to the page body.
  const returnTo = useRef<Element | null>(typeof document === 'undefined' ? null : document.activeElement);

  // The card's one menu (menus/): Approve once, Always for this, Decline, Ask why. Every row calls what the
  // card's own buttons call, behind the same pause (an answer in flight, or something covering the card):
  // it is read when the row is chosen, not when the menu opened.
  const navigate = useNavigate();
  const pausedRef = useRef(blocked);
  pausedRef.current = blocked;
  const answer = (run: () => void) => () => {
    if (!pausedRef.current) run();
  };
  const menu = useObjectMenu(() =>
    approvalTarget({
      id: approval.id,
      critical,
      editing,
      paused: busy
        ? 'An answer is on its way.'
        : visible
          ? null
          : 'Something is covering this request, so answers are paused.',
      approveOnce: answer(() => void decide('approve', false, { once: true })),
      deny: answer(() => void decide('deny')),
      remember: () => {
        setRememberOpen(true);
        // The choices are drawn once the fold opens: look for them after that render.
        setTimeout(() => {
          const el = contentRef.current?.querySelector<HTMLElement>('[data-remember] [role="radio"]');
          el?.scrollIntoView({ block: 'nearest' });
          el?.focus();
        }, 0);
      },
      askWhy: () => {
        const thread = approval.threadId;
        if (!thread) return notify({ level: 'info', title: 'Why it asked', body: approval.reason });
        // Decide later: the request stays waiting. The question waits in the thread's box, unsent.
        setOpen(false);
        void navigate({ to: '/t/$threadId', params: { threadId: thread } }).then(() =>
          setTimeout(
            () =>
              void import('../lib/selectionActions').then((m) =>
                m.insertInComposer(thread, `Why do you need to ${approval.action} ${approval.resource}?`),
              ),
            0,
          ),
        );
      },
      container: contentRef.current,
    }),
  );

  // State starts fresh per approval: AppShell keys this dialog by approval id.
  // (Resetting in an effect on open raced a quick first click.)

  const decide = async (
    decision: 'approve' | 'deny',
    withChanges = false,
    /** The menu's "Approve once": whatever is chosen under Remember, this answers just this request. */
    opts: { once?: boolean } = {},
  ) => {
    const remembered = !critical && !editing && scope !== 'once' && !opts.once;
    if (!demo) {
      setBusy(true);
      setRefusal(null);
      try {
        await api.post(`/approvals/${approval.id}`, {
          decision,
          scope: critical || editing || opts.once ? 'once' : scope,
          ...(remembered && { pattern }),
          ...(remembered && ttl !== '0' && { ttl_seconds: Number(ttl) }),
          ...(withChanges && { updated_args: draft }),
        });
      } catch (error) {
        // Changed arguments refused: say why here, and keep the question open.
        if (withChanges && error instanceof ApiCallError && error.status === 422) {
          setRefusal({ title: error.body.error.title, hint: error.body.error.hint });
          return;
        }
        notify({ level: 'error', ...errorText(error) });
        return;
      } finally {
        setBusy(false);
      }
    }
    const left = await moveOn([approval.id]);
    notify({
      level: decision === 'approve' ? 'success' : 'info',
      title:
        decision === 'approve'
          ? withChanges
            ? 'Approved with your changes. The agent is carrying on.'
            : 'Approved. The agent is carrying on.'
          : 'Declined. The agent has been told.',
      body:
        [
          remembered
            ? `${decision === 'approve' ? 'Approved' : 'Declined'} ${SCOPES.find((s) => s.id === scope)?.label.toLowerCase()}: ${pattern}.`
            : '',
          left ? `${left} more waiting in this thread.` : '',
        ]
          .filter(Boolean)
          .join(' ') || undefined,
    });
  };

  /**
   * R1: approve and allow similar calls: the grant Core works out from the real call (in this thread in
   * Balanced, in the tier's scope in Auto), exactly as the line above the buttons says.
   */
  const decideSimilar = async () => {
    const offer = approval.similar;
    if (!offer) return;
    if (!demo) {
      setBusy(true);
      try {
        await api.post(`/approvals/${approval.id}`, { decision: 'approve', similar: true });
      } catch (error) {
        notify({ level: 'error', ...errorText(error) });
        return;
      } finally {
        setBusy(false);
      }
    }
    const left = await moveOn([approval.id]);
    notify({
      level: 'success',
      title: 'Approved, and similar calls are allowed. The agent is carrying on.',
      body: [
        `${offer.covers}, ${SIMILAR_WHERE[offer.scope]}. Revoke it in Settings › Privacy and permissions.`,
        left ? `${left} more waiting in this thread.` : '',
      ]
        .filter(Boolean)
        .join(' '),
    });
  };
  const similar = !critical && !editing ? approval.similar : undefined;
  // Auto keeps "approve similar" as the primary choice beside the buttons; Balanced folds it under Remember this.
  const similarUp = similar?.tier === 'auto' ? similar : undefined;

  // KB1: A and D answer the request in front of you, just this once, by the same function the buttons call, behind
  // the same pause (an answer in flight, or something covering the card). A critical request takes a held A.
  const approveByKey = answer(() => void decide('approve', false, { once: true }));
  const hold = useHold('a', approveByKey);
  useBinding(
    'approval.allow',
    () => {
      // Changing the arguments turns the answer into "Approve once with changes", which is the button's alone.
      if (pausedRef.current || editing) return;
      if (critical) hold.begin();
      else approveByKey();
    },
    open,
  );
  useBinding(
    'approval.deny',
    () => {
      if (!pausedRef.current) void decide('deny', false, { once: true });
    },
    open,
  );

  /**
   * After an answer: read what is still waiting, and go to the next request in
   * this thread, or close when there is none. Returns how many are left here.
   */
  const moveOn = async (answered: string[]): Promise<number> => {
    const fresh = await freshPending(demo, answered).catch(() => null);
    if (!fresh) {
      void queryClient.invalidateQueries({ queryKey: keys.approvals });
      setOpen(false);
      setMark('idle');
      return 0;
    }
    const here = fresh.filter((a) => (a.threadId ?? null) === (approval.threadId ?? null));
    // Focus first, then the list: the focused request is never missing from it.
    if (here[0]) setOpen(true, here[0].id);
    else {
      setOpen(false);
      setMark('idle');
    }
    queryClient.setQueryData(keys.approvals, fresh);
    return here.length;
  };

  /** Answer another waiting request in place, just this once. */
  const decideOther = async (id: string, decision: 'approve' | 'deny') => {
    if (!demo) {
      setBusy(true);
      try {
        await api.post(`/approvals/${id}`, { decision, scope: 'once' });
      } catch (error) {
        notify({ level: 'error', ...errorText(error) });
        return;
      } finally {
        setBusy(false);
      }
    }
    const fresh = await freshPending(demo, [id]).catch(() => null);
    if (fresh) queryClient.setQueryData(keys.approvals, fresh);
    else void queryClient.invalidateQueries({ queryKey: keys.approvals });
  };

  /**
   * Approve or decline every request waiting here. A remembered answer goes first,
   * on this request, so Core settles the others it covers; the rest are
   * answered once. Critical requests are never allowed in bulk.
   */
  const decideAll = async (decision: 'approve' | 'deny') => {
    const answered: string[] = [];
    if (!demo) {
      setBusy(true);
      try {
        if (remembering) {
          await api.post(`/approvals/${approval.id}`, {
            decision,
            scope,
            pattern,
            ...(ttl !== '0' && { ttl_seconds: Number(ttl) }),
          });
          answered.push(approval.id);
        }
        const still = remembering ? await freshPending(false, answered) : [approval, ...others];
        const ids = still
          .filter((a) => (a.threadId ?? null) === (approval.threadId ?? null))
          .filter((a) => decision === 'deny' || a.tier !== 'critical')
          .map((a) => a.id);
        if (ids.length) await api.post('/approvals/batch', { approval_ids: ids, decision });
        answered.push(...ids);
      } catch (error) {
        notify({ level: 'error', ...errorText(error) });
        return;
      } finally {
        setBusy(false);
      }
    } else {
      answered.push(
        approval.id,
        ...others.filter((a) => decision === 'deny' || a.tier !== 'critical').map((a) => a.id),
      );
    }
    const left = await moveOn(answered);
    notify({
      level: decision === 'approve' ? 'success' : 'info',
      title:
        decision === 'approve' ? 'Approved. The agent is carrying on.' : 'Declined. The agent has been told.',
      body: left
        ? `${left} critical ${left === 1 ? 'request is' : 'requests are'} still waiting: answer each one.`
        : undefined,
    });
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal container={typeof document === 'undefined' ? undefined : protectedLayer()}>
        <Dialog.Overlay />
        <Dialog.Content
          ref={contentRef}
          {...menu.bind}
          className="approval"
          data-tier={approval.tier}
          aria-describedby={approval.note ? 'approval-desc approval-note' : 'approval-desc'}
          // Land on the question itself: neither answer should be one keypress away.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement | null)?.focus();
          }}
          onCloseAutoFocus={(e) => {
            const el = returnTo.current;
            if (el instanceof HTMLElement && el.isConnected) {
              e.preventDefault();
              el.focus();
            }
          }}
          // Escape closes the card's menu first, and the card only when no menu is open.
          onEscapeKeyDown={(e) => {
            if (menu.open) e.preventDefault();
          }}
          tabIndex={-1}
        >
          {menu.node}
          <div className="approval__head">
            <span className="approval__badges">
              <TierBadge tier={approval.tier} />
              {waitingCount > 1 ? (
                <span className="approval__count" data-num>
                  {waitingCount} waiting
                </span>
              ) : null}
            </span>
            <Dialog.Close
              className={buttonClass({ variant: 'bar', size: 'sm', icon: true })}
              aria-label="Decide later"
            >
              <Icon name="close" size={14} />
            </Dialog.Close>
          </div>
          <Dialog.Title>
            {critical ? 'NVX Ancile needs your go-ahead for this' : 'Approve this action?'}
          </Dialog.Title>
          <p id="approval-desc" className="ap-dialog__lede">
            {approval.reason}
          </p>
          {approval.note ? (
            <p id="approval-note" className="approval__note">
              {approval.note}
            </p>
          ) : null}
          {approval.needToKnow ? (
            <Suspense fallback={<NeedToKnowLoading />}>
              <NeedToKnowAsk info={approval.needToKnow} runId={approval.runId} />
            </Suspense>
          ) : null}

          <Fold
            label={SHOW_THE_CALL}
            open={callOpen}
            onToggle={() => setCallOpen((x) => !x)}
            forced={editing}
          >
            <CallFacts
              approval={approval}
              first={
                approval.threadId ? (
                  <>
                    <dt>Thread</dt>
                    <dd>
                      <Link
                        to="/t/$threadId"
                        params={{ threadId: approval.threadId }}
                        className="approval__thread"
                        onClick={() => setOpen(false)}
                      >
                        {thread?.title || 'Untitled thread'}
                      </Link>
                    </dd>
                  </>
                ) : null
              }
            />
            {editing ? (
              <section className="approval__edit" aria-label="Edit before approving">
                <div className="approval__edit-head">
                  <span>Change what it will do</span>
                  <Button
                    type="button"
                    variant="link"
                    onClick={() => {
                      setEditing(false);
                      setDraft(approval.args);
                      setDraftValid(true);
                      setRefusal(null);
                    }}
                  >
                    Discard changes
                  </Button>
                </div>
                <ArgsEditor
                  tool={approval.tool}
                  original={approval.args}
                  value={draft}
                  onChange={(v, valid) => {
                    setDraftValid(valid);
                    if (valid) setDraft(v);
                    setRefusal(null);
                  }}
                />
              </section>
            ) : (
              <CallPreview approval={approval} />
            )}
            {editable && !editing ? (
              <Button
                type="button"
                variant="link"
                className="approval__edit-btn"
                onClick={() => {
                  setEditing(true);
                  setScope('once');
                }}
                disabled={blocked}
              >
                <Icon name="edit" size={13} />
                Edit before approving
              </Button>
            ) : null}
          </Fold>
          {refusal ? (
            <p className="approval__refusal" role="alert">
              <Icon name="alert" size={14} />
              <span>
                <strong>{refusal.title}</strong> {refusal.hint}
              </span>
            </p>
          ) : null}

          {critical ? (
            <p className="approval__critical">
              <Icon name="warn" size={14} />
              Critical actions are never remembered. NVX Ancile will ask every time.
            </p>
          ) : editing ? (
            <p className="approval__critical approval__once">
              <Icon name="shield" size={14} />
              Changes apply to this call only, so remembering is off while you edit.
            </p>
          ) : (
            <Fold label="Remember this" open={rememberOpen} onToggle={() => setRememberOpen((x) => !x)}>
              <ApprovalRemember
                approval={approval}
                others={others}
                scopes={scopes}
                notebookId={notebookId}
                notebookTitle={notebookTitle}
                pattern={pattern}
                setPattern={setPattern}
                custom={custom}
                setCustom={setCustom}
                scope={scope}
                setScope={setScope}
                ttl={ttl}
                setTtl={setTtl}
                remembering={remembering}
                lead={
                  similar && !similarUp ? (
                    <div className="approval__similar-row">
                      <SimilarLine offer={similar} reason={approval.autonomy?.reason} />
                      <SimilarButton
                        offer={similar}
                        primary={false}
                        disabled={blocked}
                        onAllow={() => void decideSimilar()}
                      />
                    </div>
                  ) : undefined
                }
              />
            </Fold>
          )}

          {others.length ? (
            <Fold
              label={
                <>
                  Also waiting in this thread <span data-num>({others.length})</span>
                </>
              }
              open={queueOpen}
              onToggle={() => setQueueOpen((x) => !x)}
            >
              <ApprovalQueue
                others={others}
                waitingCount={waitingCount}
                approvable={allowable}
                blocked={blocked}
                editing={editing}
                remembering={remembering}
                pattern={pattern}
                onOpen={(id) => setOpen(true, id)}
                onOne={(id, decision) => void decideOther(id, decision)}
                onAll={(decision) => void decideAll(decision)}
              />
            </Fold>
          ) : null}

          {visible ? null : (
            <p className="approval__hidden" role="alert">
              {COVERED_WORDS}
            </p>
          )}
          {similarUp ? <SimilarLine offer={similarUp} reason={approval.autonomy?.reason} /> : null}
          <div
            className="ap-dialog__actions"
            data-tour="approval-choices"
            data-similar={similarUp ? true : undefined}
          >
            <Button
              type="button"
              onClick={() => void decide('deny')}
              disabled={blocked}
              data-protected-action
              aria-keyshortcuts="D"
              title={critical || editing || scope === 'once' ? 'Press D to decline' : undefined}
            >
              {critical || editing || scope === 'once' ? DECLINE : 'Decline and remember'}
            </Button>
            {similarUp ? (
              <SimilarButton
                offer={similarUp}
                primary={scope === 'once'}
                disabled={blocked}
                onAllow={() => void decideSimilar()}
              />
            ) : null}
            {editing ? (
              <Button
                type="button"
                variant="primary"
                onClick={() => void decide('approve', true)}
                disabled={blocked || !changed}
                data-protected-action
                title={!draftValid ? 'Fix the JSON first' : !changed ? 'Nothing changed yet' : undefined}
              >
                Approve once with changes
              </Button>
            ) : (
              <Button
                variant={similarUp && scope === 'once' ? 'secondary' : 'primary'}
                onClick={() => void decide('approve')}
                disabled={blocked}
                data-autofocus
                data-protected-action
                aria-keyshortcuts="A"
                data-hold={hold.holding || undefined}
                style={
                  hold.holding
                    ? ({ '--hold': `${Math.round(hold.progress * 100)}%` } as CSSProperties)
                    : undefined
                }
                title={
                  critical
                    ? 'Hold A for a second to approve once'
                    : scope === 'once'
                      ? 'Press A to approve once'
                      : undefined
                }
              >
                {hold.holding
                  ? 'Keep holding A'
                  : critical || scope === 'once'
                    ? APPROVE_ONCE
                    : 'Approve and remember'}
              </Button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
