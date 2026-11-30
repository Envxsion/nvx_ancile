/**
 * ------------------------------------------------------------------
 *  Title    |  A run's own folder: the card
 *  Ref      |  RP2a item 4 · packages/contracts/src/worktrees.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A run that worked in its own git worktree (or a copy,
 *           |  for a folder without git) shows one card under its
 *           |  answer: where it worked, what it changed, and the four
 *           |  things you can do with it when it ends: review the
 *           |  changes, merge them, keep the branch, or discard it.
 *           |  A run that shared the folder shows nothing.
 *  How      |  `WorktreeCardView` draws a card Core sent (and, when
 *           |  they are open, its review, its merge preview and the
 *           |  one question it may be asking). `WorktreeRunCard` asks
 *           |  Core for the run's card, and answers each button. A
 *           |  merge that would overwrite a file changed in your
 *           |  folder meanwhile asks first ("Merge anyway"); a
 *           |  discard of work in no other branch asks first
 *           |  ("Discard anyway"). Nothing is decided silently.
 *  Note     |  Quiet by default (QU1): no card for an ordinary run;
 *           |  the setup notes are folded away; the "not a sandbox"
 *           |  line is the one thing always said. Tokens only.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type {
  WorktreeAction,
  WorktreeCard,
  WorktreeMergePreview,
  WorktreeProposal,
  WorktreeReview,
  WorktreeSharedOffer,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiCallError } from '../lib/api';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import {
  actOnWorktree,
  continueInCopy,
  fetchRunOffers,
  fetchRunWorktrees,
  headOf,
  offersKey,
  summaryOf,
  worktreeKey,
} from './data';

/** The one question a card may be asking. */
export type WorktreeAsk =
  | { kind: 'overlap'; files: string[] }
  | { kind: 'unmerged'; words: string }
  | { kind: 'conflicts'; files: string[] }
  | null;

export interface WorktreeCardViewProps {
  card: WorktreeCard;
  review?: WorktreeReview | null;
  preview?: WorktreeMergePreview | null;
  ask?: WorktreeAsk;
  /** What the last merge said when it stopped on conflicts. */
  stoppedOn?: string[];
  busy?: boolean;
  onAct(action: WorktreeAction): void;
  onCancelAsk?(): void;
}

const list = (files: string[]) =>
  files.length > 4 ? `${files.slice(0, 4).join(', ')} and ${files.length - 4} more` : files.join(', ');

const EXTRA = ['pause', 'stack', 'queue', 'confirm'];

/** What the queue is doing or waiting for, in words. */
function queueWords(q: NonNullable<WorktreeCard['queue']>): string {
  if (q.state === 'waiting') return 'In the merge queue. It merges after the runs ahead of it.';
  if (q.state === 'working') return 'Taking the newest changes in and running its checks.';
  if (q.state === 'merged') return q.note ?? 'Merged.';
  return q.note ?? 'The merge queue is waiting for you.';
}

/** The words of the one button that answers what the queue asked. */
function confirmLabel(card: WorktreeCard): string {
  const q = card.queue;
  if (q?.state === 'merged_checks_failed') return 'Carry on with the next run';
  if (q?.approval) return 'Run the check';
  return 'Keep both and continue';
}

/** A list proposed for a project that has none: Use it, Edit it first, or Not now. Nothing is written without a yes. */
export function ProposalBlock({
  proposal,
  busy,
  onAct,
}: {
  proposal: WorktreeProposal;
  busy?: boolean;
  onAct(a: WorktreeAction): void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const useEdited = () => {
    try {
      setBad(null);
      onAct({ op: 'list', choice: 'use', config: JSON.parse(text ?? '{}') });
    } catch {
      setBad('That is not valid JSON yet.');
    }
  };
  return (
    <div className="wt-card__ask" role="group" aria-label="A list for this project">
      <p>NVX Ancile can give each run its own ports and names. This is what the project already shows.</p>
      <ul>
        {proposal.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      {text !== null ? (
        <>
          <textarea
            className="wt-card__out"
            aria-label=".ancile/worktree.json"
            rows={Math.min(14, text.split('\n').length + 1)}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {bad ? <p className="wt-card__warn">{bad}</p> : null}
        </>
      ) : (
        <details className="wt-card__notes">
          <summary>The list</summary>
          <pre className="wt-card__out">{proposal.text}</pre>
        </details>
      )}
      <div className="wt-card__buttons">
        {text !== null ? (
          <Button type="button" size="sm" busy={busy} onClick={useEdited}>
            Use this list
          </Button>
        ) : (
          <>
            <Button type="button" size="sm" busy={busy} onClick={() => onAct({ op: 'list', choice: 'use' })}>
              Use it
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setText(proposal.text)}>
              Edit
            </Button>
          </>
        )}
        <Button
          type="button"
          size="sm"
          variant="quiet"
          busy={busy}
          onClick={() => onAct({ op: 'list', choice: 'later' })}
        >
          Not now
        </Button>
      </div>
    </div>
  );
}

/** A resumed Claude Code session that shares its folder with a run that is writing there. */
export function SharedOfferView({
  offer,
  busy,
  onContinue,
}: {
  offer: WorktreeSharedOffer;
  busy?: boolean;
  onContinue(runId: string): void;
}) {
  return (
    <section className="wt-card" data-status="running" aria-label="This session shares its folder">
      <p className="wt-card__warn">{offer.message}</p>
      <div className="wt-card__buttons">
        <Button type="button" size="sm" busy={busy} onClick={() => onContinue(offer.run_id)}>
          Continue in a copy
        </Button>
      </div>
    </section>
  );
}

export function WorktreeCardView({
  card,
  review,
  ask,
  stoppedOn,
  busy,
  onAct,
  onCancelAsk,
}: WorktreeCardViewProps) {
  if (card.status === 'discarded') return null;
  const done = card.status === 'finished' || card.status === 'interrupted' || card.status === 'kept';
  const mergeLabel =
    card.mode === 'snapshot' ? 'Copy changes back' : `Merge into ${card.base_branch ?? 'your branch'}`;
  const setupWaiting = card.setup.state === 'needs_approval';
  return (
    <section className="wt-card" data-status={card.status} aria-label="This run's own folder">
      <p className="wt-card__head">
        <span className="wt-card__title">{headOf(card)}</span>
        {card.branch ? (
          <code className="wt-card__branch" title="The branch this run's work is on">
            {card.branch}
          </code>
        ) : null}
      </p>
      {card.changes && done ? <p className="wt-card__sum">{summaryOf(card)}</p> : null}
      {card.changes?.overlap.length && done && card.status !== 'merged' ? (
        <p className="wt-card__warn">
          Also changed in your folder since this run started: {list(card.changes.overlap)}.
        </p>
      ) : null}
      {setupWaiting ? (
        <p className="wt-card__setup">
          <span>
            The project's setup command is waiting for you: <code>{card.setup.command}</code>
          </span>
          <Button type="button" variant="link" size="sm" busy={busy} onClick={() => onAct({ op: 'setup' })}>
            Run setup
          </Button>
        </p>
      ) : null}
      {card.setup.state === 'failed' ? (
        <details className="wt-card__notes">
          <summary>Setup failed (exit {card.setup.exit_code})</summary>
          <pre className="wt-card__out">{card.setup.output_tail}</pre>
        </details>
      ) : null}
      {card.setup.state === 'refused' ? <p className="wt-card__warn">{card.setup.reason}</p> : null}
      {stoppedOn?.length ? (
        <p className="wt-card__warn">
          The merge stopped on {list(stoppedOn)}. Resolve the conflicts in the repository panel, or abort the
          merge there.
        </p>
      ) : null}
      {card.layout.kind !== 'split' ? <p className="wt-card__sum">{card.layout.why}</p> : null}
      {card.seam ? <p className="wt-card__sum">{card.seam}</p> : null}
      {card.finishing_later ? <p className="wt-card__sum">{card.finishing_later}</p> : null}
      {card.merge_blocked && done ? <p className="wt-card__warn">{card.merge_blocked}</p> : null}
      {card.proposal ? <ProposalBlock proposal={card.proposal} busy={busy} onAct={onAct} /> : null}
      {card.overlaps.length ? (
        <p className="wt-card__warn">
          Its work overlaps another run's in {list(card.overlaps.flatMap((o) => o.files))}. Git would stop on
          these files if both were merged now.
        </p>
      ) : null}
      {card.queue ? (
        <div className="wt-card__queue">
          <p className="wt-card__warn">{queueWords(card.queue)}</p>
          {card.queue.joins.map((j) => (
            <p key={j.path} className="wt-card__sum">
              {j.path}: {j.preview}.
            </p>
          ))}
          {card.queue.output_tail ? <pre className="wt-card__out">{card.queue.output_tail}</pre> : null}
        </div>
      ) : null}
      {!ask && card.offers.some((o) => EXTRA.includes(o)) ? (
        <div className="wt-card__buttons">
          {card.offers.includes('pause') ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              busy={busy}
              onClick={() => onAct({ op: 'pause' })}
            >
              Pause this run
            </Button>
          ) : null}
          {card.offers.includes('stack') && card.overlaps[0] ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              busy={busy}
              onClick={() =>
                onAct({ op: 'stack', onto_run: (card.overlaps[0] as { run_id: string }).run_id })
              }
            >
              Move it onto the other run's branch
            </Button>
          ) : null}
          {card.offers.includes('queue') && card.merge_target ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                busy={busy}
                onClick={() =>
                  onAct({ op: 'queue', into: (card.merge_target as { started_on: string }).started_on })
                }
              >
                Add to the queue for {card.merge_target.started_on}, where it started
              </Button>
              {card.merge_target.now_on ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  busy={busy}
                  onClick={() => onAct({ op: 'queue', into: card.merge_target?.now_on ?? undefined })}
                >
                  Add to the queue for {card.merge_target.now_on}, where you are now
                </Button>
              ) : null}
            </>
          ) : card.offers.includes('queue') ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              busy={busy}
              onClick={() => onAct({ op: 'queue' })}
            >
              Add to the merge queue
            </Button>
          ) : null}
          {card.offers.includes('confirm') ? (
            <Button type="button" size="sm" busy={busy} onClick={() => onAct({ op: 'confirm' })}>
              {confirmLabel(card)}
            </Button>
          ) : null}
        </div>
      ) : null}

      {ask ? (
        <div className="wt-card__ask" role="group" aria-label="Before this goes ahead">
          {ask.kind === 'overlap' ? (
            <p>
              {list(ask.files)} {ask.files.length === 1 ? 'was' : 'were'} changed in your folder since this
              run started. Git will stop and show you any real conflict.
            </p>
          ) : ask.kind === 'unmerged' ? (
            <p>{ask.words}</p>
          ) : (
            <p>
              Merging will stop on conflicts in {list(ask.files)}. You resolve them side by side afterwards.
            </p>
          )}
          <div className="wt-card__buttons">
            {ask.kind === 'overlap' ? (
              <Button
                type="button"
                size="sm"
                busy={busy}
                onClick={() => onAct({ op: 'merge', acknowledge_overlap: true })}
              >
                Merge anyway
              </Button>
            ) : ask.kind === 'conflicts' ? (
              <Button
                type="button"
                size="sm"
                busy={busy}
                onClick={() => onAct({ op: 'merge', acknowledge_overlap: true })}
              >
                Merge and resolve the conflicts
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="danger"
                busy={busy}
                onClick={() => onAct({ op: 'discard', confirm_unmerged: true })}
              >
                Discard anyway
              </Button>
            )}
            <Button type="button" size="sm" variant="quiet" onClick={() => onCancelAsk?.()}>
              Not now
            </Button>
          </div>
        </div>
      ) : done ? (
        <div className="wt-card__buttons">
          {card.offers.includes('review') ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              busy={busy}
              onClick={() => onAct({ op: 'review' })}
            >
              Review changes
            </Button>
          ) : null}
          {card.offers.includes('merge') && card.merge_target ? (
            <>
              <Button
                type="button"
                size="sm"
                busy={busy}
                disabled={!!card.merge_blocked}
                onClick={() =>
                  onAct({ op: 'merge', into: (card.merge_target as { started_on: string }).started_on })
                }
              >
                Merge into {card.merge_target.started_on}, where it started
              </Button>
              {card.merge_target.now_on ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  busy={busy}
                  disabled={!!card.merge_blocked}
                  onClick={() => onAct({ op: 'merge', into: card.merge_target?.now_on ?? undefined })}
                >
                  Merge into {card.merge_target.now_on}, where you are now
                </Button>
              ) : null}
            </>
          ) : card.offers.includes('merge') ? (
            <Button
              type="button"
              size="sm"
              busy={busy}
              disabled={!!card.merge_blocked}
              onClick={() => onAct({ op: 'merge' })}
            >
              {mergeLabel}
            </Button>
          ) : null}
          {card.offers.includes('keep') ? (
            <Button type="button" size="sm" variant="quiet" busy={busy} onClick={() => onAct({ op: 'keep' })}>
              Keep the branch
            </Button>
          ) : null}
          {card.offers.includes('discard') ? (
            <Button
              type="button"
              size="sm"
              variant="link-danger"
              busy={busy}
              onClick={() => onAct({ op: 'discard' })}
            >
              Discard
            </Button>
          ) : null}
        </div>
      ) : null}

      {review ? (
        <ul className="wt-card__files" aria-label="Files this run changed">
          {review.files.map((f) => (
            <li key={f.path} className="wt-card__file">
              <span className="wt-card__status">{f.status}</span>
              <span className="wt-card__path">{f.path}</span>
              {f.additions !== null && f.deletions !== null ? (
                <span className="wt-card__num">
                  +{f.additions} -{f.deletions}
                </span>
              ) : null}
            </li>
          ))}
          {review.more ? <li className="wt-card__file">More files than are listed here.</li> : null}
        </ul>
      ) : null}
      {card.notes.length ? (
        <details className="wt-card__notes">
          <summary>How its folder was set up</summary>
          <ul>
            {card.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </details>
      ) : null}
      <p className="wt-card__sandbox">{card.not_sandbox}</p>
    </section>
  );
}

/** The card for a run: nothing when the run shared its folder. */
export function WorktreeRunCard({ runId }: { runId: string }) {
  const q = useQuery({
    queryKey: worktreeKey(runId),
    queryFn: () => fetchRunWorktrees(runId),
    staleTime: 5_000,
    refetchInterval: (query) => (query.state.data?.some((c) => c.status === 'running') ? 4_000 : false),
    retry: false,
  });
  const [review, setReview] = useState<WorktreeReview | null>(null);
  const [ask, setAsk] = useState<WorktreeAsk>(null);
  const [stoppedOn, setStoppedOn] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const offers = useQuery({
    queryKey: offersKey(runId),
    queryFn: () => fetchRunOffers(runId),
    staleTime: 5_000,
    retry: false,
  });
  const card = q.data?.[0];
  const offer = offers.data?.[0];
  const carryOn = async (id: string) => {
    setBusy(true);
    try {
      const done = await continueInCopy(id);
      notify({ level: 'info', title: 'Continuing in a copy', body: done.seam });
      await queryClient.invalidateQueries({ queryKey: worktreeKey(runId) });
      await queryClient.invalidateQueries({ queryKey: offersKey(runId) });
    } catch (err) {
      const e = err instanceof ApiCallError ? err.body.error : null;
      notify({ level: 'warn', title: e?.title ?? 'That did not work', body: e?.hint ?? 'Try again.' });
    } finally {
      setBusy(false);
    }
  };
  if (!card)
    return offer ? <SharedOfferView offer={offer} busy={busy} onContinue={(r) => void carryOn(r)} /> : null;

  const act = async (action: WorktreeAction) => {
    setBusy(true);
    try {
      const res = await actOnWorktree(card.id, action);
      if (res.review) setReview(res.review);
      setStoppedOn(res.merge?.conflicts ?? []);
      setAsk(null);
      if (action.op === 'merge' && !res.merge?.conflicts.length)
        notify({
          level: 'info',
          title: 'Merged',
          body: res.merge?.output || 'The work of the run is merged.',
        });
      await queryClient.invalidateQueries({ queryKey: worktreeKey(runId) });
      if (action.op === 'merge' || action.op === 'discard')
        void queryClient.invalidateQueries({ queryKey: ['repos'] });
    } catch (err) {
      const e = err instanceof ApiCallError ? err.body.error : null;
      if (e?.code === 'worktree.overlap')
        setAsk({ kind: 'overlap', files: (e.detail ?? '').split('\n').filter(Boolean) });
      else if (e?.code === 'worktree.unmerged') setAsk({ kind: 'unmerged', words: `${e.title}. ${e.hint}` });
      else notify({ level: 'warn', title: e?.title ?? 'That did not work', body: e?.hint ?? 'Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorktreeCardView
      card={card}
      review={review}
      ask={ask}
      stoppedOn={stoppedOn}
      busy={busy}
      onAct={(a) => void act(a)}
      onCancelAsk={() => setAsk(null)}
    />
  );
}
