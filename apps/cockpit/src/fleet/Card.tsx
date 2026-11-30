/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: a run, a burst, a card that needs you
 *  Ref      |  roadmap AB1 · packages/contracts/src/fleet.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The three things a column holds. A row is one run at a
 *           |  fixed height (so a long column can be windowed): a shape,
 *           |  the title, one line of where and when, and Dismiss on a
 *           |  finished one. A burst is the runs of one request folded
 *           |  into "3 agents working" that opens to each. A card that
 *           |  needs you says what it waits for and can be answered
 *           |  where it is.
 *  How      |  Presentational: the container hands in what to do when
 *           |  a run is opened or dismissed. In place, an approval is
 *           |  Decline or Approve once, the card's own words
 *           |  (approvals/AnswerOnce.tsx: POST /approvals/:id, just this
 *           |  once, never a remembered grant, as the thread's own queue
 *           |  does), behind the protected layer (custom CSS off, answers
 *           |  wait while something covers the card); a critical request or one a rule
 *           |  paused is opened in the approval dialog, as in the
 *           |  thread. A question is the surface host itself (the same
 *           |  checks and the same route); a worktree run is the
 *           |  finished-run card. Nothing here decides anything.
 *  Note     |  Amber is Needs you's alone, and its diamond is a shape
 *           |  no other state has. Violet is not used.
 * ------------------------------------------------------------------
 */

import { Button, IconButton, Popover } from '@nvx/aperture';
import type { FleetBurst, FleetCard } from '@nvx/contracts';
import { lazy, type RefObject, Suspense, useRef, useState } from 'react';
import { useProtect } from '../app/protected';
import { AnswerOnce } from '../approvals/AnswerOnce';
import { queryClient } from '../lib/query';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';
import { fleetKeys } from './api';
import { cardLabel, endedLine, headOf, metaOf, needLine, SHAPE_OF, type Shape, stateWords } from './words';

/** One row's height in px. Fixed so a long column can be windowed without measuring. */
export const ROW_H = 56;

const SurfaceBlock = lazy(() =>
  import('../surfaces/SurfaceBlock').then((m) => ({ default: m.SurfaceBlock })),
);
const WorktreeRunCard = lazy(() =>
  import('../worktrees/WorktreeCard').then((m) => ({ default: m.WorktreeRunCard })),
);

/** The shape of each state, as a small SVG so colour is never the only difference. */
const GLYPH: Record<Shape, React.ReactNode> = {
  diamond: <path data-fill="" d="M6 0.5 11.5 6 6 11.5 0.5 6Z" />,
  ring: <circle data-line="" cx="6" cy="6" r="4.5" strokeDasharray="21 8" />,
  dot: <circle data-fill="" cx="6" cy="6" r="4" />,
  square: <rect data-line="" x="1.5" y="1.5" width="9" height="9" />,
  triangle: <path data-fill="" d="M6 1.5 11 10.5H1Z" />,
  dash: <rect data-fill="" x="1" y="5" width="10" height="2" rx="1" />,
  hollow: <circle data-line="" cx="6" cy="6" r="4" />,
  slash: (
    <>
      <circle data-line="" cx="6" cy="6" r="4.5" />
      <path data-line="" d="M2.8 9.2 9.2 2.8" />
    </>
  ),
  half: (
    <>
      <circle data-line="" cx="6" cy="6" r="4.5" />
      <path data-fill="" d="M6 1.5A4.5 4.5 0 0 0 6 10.5Z" />
    </>
  ),
};

export function Mark({ state }: { state: FleetCard['state'] }) {
  const shape = SHAPE_OF[state];
  return (
    <span className="fl-mark" data-shape={shape} data-state={state} aria-hidden="true">
      <svg viewBox="0 0 12 12" focusable="false" aria-hidden="true">
        {GLYPH[shape]}
      </svg>
    </span>
  );
}

/** A state worth saying on a row: the ones the column's own name does not already say. */
const QUIET: ReadonlySet<string> = new Set(['working', 'done', 'queued']);

export interface RowProps {
  card: FleetCard;
  now: number;
  presenting: boolean;
  onOpen: (c: FleetCard) => void;
  /** Present on Ended only. */
  onDismiss?: (c: FleetCard) => void;
  style?: React.CSSProperties;
  tabbable?: boolean;
  index?: number;
  total?: number;
  onFocusRow?: (i: number) => void;
}

/** True when opening the run goes somewhere: it has a thread, and its notebook is not deleted. */
export const canOpen = (c: FleetCard): boolean => c.thread_id !== null && !c.notebook_gone;

export function RunRow({
  card,
  now,
  presenting,
  onOpen,
  onDismiss,
  style,
  tabbable = true,
  index,
  total,
  onFocusRow,
}: RowProps) {
  const open = canOpen(card);
  const said = QUIET.has(card.state) ? null : stateWords(card.state);
  // A run Ancile stopped says what happened and what to do, where a run's own line would be; where and when are in the tooltip.
  const ended = endedLine(card);
  const where = metaOf(card, now, presenting);
  return (
    <li
      className="fl-row"
      style={style}
      data-state={card.state}
      data-private={card.private || undefined}
      aria-setsize={total}
      aria-posinset={index === undefined ? undefined : index + 1}
    >
      <button
        type="button"
        className="fl-row__main"
        data-row-main=""
        data-i={index}
        tabIndex={tabbable ? 0 : -1}
        disabled={!open}
        aria-label={cardLabel(card, now, presenting)}
        title={card.notebook_gone ? 'Its notebook is deleted' : undefined}
        onFocus={() => index !== undefined && onFocusRow?.(index)}
        onClick={() => onOpen(card)}
      >
        <Mark state={card.state} />
        <span className="fl-row__text">
          <span className="fl-row__head">{headOf(card)}</span>
          <span
            className="fl-row__meta"
            title={[
              ended ? stateWords(card.state) : said,
              card.private ? 'Private notebook' : null,
              where,
              ended,
            ]
              .filter(Boolean)
              .join(' · ')}
          >
            {said && !ended ? <span className="fl-row__said">{said}</span> : null}
            {card.private ? <Icon name="lock" size={12} aria-label="Private notebook" /> : null}
            {ended ?? where}
          </span>
        </span>
      </button>
      {onDismiss ? (
        <IconButton
          type="button"
          size="xs"
          className="fl-row__dismiss"
          label={`Dismiss ${headOf(card)}`}
          tip={false}
          title="Dismiss. Only you stop seeing it."
          onClick={() => onDismiss(card)}
        >
          <Icon name="close" size={12} />
        </IconButton>
      ) : null}
    </li>
  );
}

export function BurstRow({
  burst,
  now,
  presenting,
  onOpen,
  onDismiss,
  style,
}: Omit<RowProps, 'card'> & { burst: FleetBurst }) {
  return (
    <li
      className="fl-row fl-row--burst"
      style={style}
      data-state={burst.state}
      data-private={burst.private || undefined}
    >
      <Popover.Root>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="fl-row__main"
            data-row-main=""
            aria-label={`${burst.label}. Show each`}
          >
            <Mark state={burst.state} />
            <span className="fl-row__text">
              <span className="fl-row__head">{burst.label}</span>
              <span className="fl-row__meta" title="From one request. Open to see each.">
                From one request. Open to see each.
              </span>
            </span>
            <Icon name="chevronDown" size={12} />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="fl-burst" align="start" aria-label={burst.label}>
            <ul className="fl-burst__list">
              {burst.cards.map((c) => (
                <RunRow
                  key={c.run_id}
                  card={c}
                  now={now}
                  presenting={presenting}
                  onOpen={onOpen}
                  {...(onDismiss ? { onDismiss } : {})}
                />
              ))}
            </ul>
            {burst.count > burst.cards.length ? (
              <p className="fl-burst__more">And {burst.count - burst.cards.length} more.</p>
            ) : null}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </li>
  );
}

/* ---- a card that needs you ---------------------------------------------------- */

/**
 * An approval answered where it is: just this once, through the same route and checks as the thread
 * (approvals/AnswerOnce.tsx). `request` is the whole card, not this row of buttons: the visibility check
 * judges the request, and a row of 28 px buttons is never 60 px tall (app/protected.ts).
 */
function ApprovalActions({ card, request }: { card: FleetCard; request: RefObject<HTMLElement | null> }) {
  const need = card.need?.kind === 'approval' ? card.need : null;
  // A critical request, or one a rule paused, is read and decided in the approval dialog, as in the thread.
  const inDialog = !!need && (need.tier === 'critical' || card.state === 'floor');
  // The request is shown where custom CSS cannot hide, cover or reword it (the answers do it themselves).
  useProtect(inDialog);
  if (!need) return null;
  return (
    <div className="fl-act">
      {need.why ? <p className="fl-act__why">{need.why.text}</p> : null}
      {inDialog ? (
        <Button type="button" size="sm" onClick={() => useUi.getState().setApproval(true, need.approval_id)}>
          Open to answer
        </Button>
      ) : (
        <AnswerOnce
          approvalId={need.approval_id}
          request={request}
          onAnswered={() => void queryClient.invalidateQueries({ queryKey: fleetKeys.all })}
        />
      )}
    </div>
  );
}

export interface NeedsYouProps {
  card: FleetCard;
  now: number;
  presenting: boolean;
  onOpen: (c: FleetCard) => void;
}

// TODO(phase-5): a long form question opens tall inside its card; offer it in a side pane instead.
/** What a card that needs you can do where it is. */
function InPlace({
  card,
  onOpen,
  request,
}: Pick<NeedsYouProps, 'card' | 'onOpen'> & { request: RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState(false);
  const need = card.need;
  if (!need) return null;
  switch (need.kind) {
    case 'approval':
      return <ApprovalActions card={card} request={request} />;
    case 'question':
      return (
        <div className="fl-act">
          <Button type="button" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide the question' : 'Answer here'}
          </Button>
          {open ? (
            <div className="fl-act__body">
              <Suspense fallback={<p className="fl-act__why">Preparing the question</p>}>
                <SurfaceBlock body={need.surface_id} />
              </Suspense>
            </div>
          ) : null}
        </div>
      );
    case 'merge':
      return (
        <div className="fl-act">
          <Button type="button" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide the changes' : 'Review and decide'}
          </Button>
          {open ? (
            <div className="fl-act__body">
              <Suspense fallback={<p className="fl-act__why">Reading the changes</p>}>
                <WorktreeRunCard runId={card.run_id} />
              </Suspense>
            </div>
          ) : null}
        </div>
      );
    default:
      return canOpen(card) ? (
        <div className="fl-act">
          <Button type="button" size="sm" onClick={() => onOpen(card)}>
            Open the thread
          </Button>
        </div>
      ) : null;
  }
}

/** A run that waits for you: amber, with its own shape, and what it waits for in words. */
export function NeedsYouCard({ card, now, presenting, onOpen }: NeedsYouProps) {
  const line = needLine(card);
  const request = useRef<HTMLLIElement>(null);
  return (
    <li ref={request} className="fl-need" data-state={card.state} data-private={card.private || undefined}>
      <div className="fl-need__head">
        <Mark state={card.state} />
        <span className="fl-need__title">
          <span className="fl-need__state">{stateWords(card.state)}</span>
          <span className="fl-need__what">{headOf(card)}</span>
        </span>
        {canOpen(card) ? (
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={() => onOpen(card)}
            aria-label={`Open ${headOf(card)}`}
          >
            Open
          </Button>
        ) : null}
      </div>
      <p className="fl-need__meta">
        {card.private ? <Icon name="lock" size={12} aria-label="Private notebook" /> : null}
        {metaOf(card, now, presenting)}
      </p>
      {line ? <p className="fl-need__line">{line}</p> : null}
      <InPlace card={card} onOpen={onOpen} request={request} />
    </li>
  );
}
