/**
 * ------------------------------------------------------------------
 *  Title    |  What was recovered
 *  Ref      |  0.2.0 row DR1 · contracts/recovered.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  After NVX Ancile stopped unexpectedly (a crash, a blue
 *           |  screen, a power cut), say so once and quietly: the
 *           |  answers that were cut off (with what arrived), the
 *           |  drafts that were kept, the runs that wait for you. It
 *           |  never blocks anything. After two crashes in ten
 *           |  minutes it offers safe mode.
 *  How      |  A row in the shell's notice row. RecoveredView draws
 *           |  it from what Core says (GET /system/recovery) and is
 *           |  what the stories draw; RecoveredStrip connects it. The
 *           |  lists are behind "Review": quiet by default. It claims
 *           |  "waiting on you" from the arbiter as a badge, so it
 *           |  takes no bold move. Resume asks the resume check
 *           |  (Retry after review) and, if it holds the run back,
 *           |  opens the thread where the notice has its lines.
 *  Note     |  Local only: nothing here is sent anywhere. Loaded
 *           |  after the shell, only when there is something to say.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { Recovery } from '@nvx/contracts/recovery';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { queryClient } from '../lib/query';
import { dismissRecovery, RECOVERY_KEY, setSafeMode, useRecovery, whenLabel } from '../lib/recovery';
import { retryAfterReview, stopRun } from '../lib/runs';
import { useClaim } from '../runtime/attention';
import '../styles/recovered.css';

const CAP = 5;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Kept: 2 answers, 1 draft and 1 run." */
export function summaryOf(r: Pick<Recovery, 'answers' | 'drafts' | 'runs'>): string {
  const parts = [
    r.answers.length ? plural(r.answers.length, 'answer', 'answers') : '',
    r.drafts.length ? plural(r.drafts.length, 'draft', 'drafts') : '',
    r.runs.length ? plural(r.runs.length, 'run', 'runs') : '',
  ].filter(Boolean);
  if (parts.length === 0) return '';
  const last = parts.pop() as string;
  return `Kept: ${parts.length ? `${parts.join(', ')} and ` : ''}${last}.`;
}

export interface RecoveredViewProps {
  recovery: Recovery;
  now?: Date;
  /** The lists start open (a story draws them so). */
  open?: boolean;
  onDismiss?: () => void;
  onOpenThread?: (threadId: string) => void;
  onResume?: (runId: string, threadId: string | null) => void;
  onStopRun?: (runId: string) => void;
  onSafeMode?: () => void;
  onStartNormally?: () => void;
}

function List<T>({
  heading,
  items,
  row,
}: {
  heading: string;
  items: T[];
  row: (item: T) => React.ReactNode;
}) {
  if (items.length === 0) return null;
  return (
    <div>
      <h3 className="recovered__heading">{heading}</h3>
      <ul className="recovered__group">
        {items.slice(0, CAP).map(row)}
        {items.length > CAP ? <li className="recovered__more">and {items.length - CAP} more</li> : null}
      </ul>
    </div>
  );
}

export function RecoveredView({
  recovery: r,
  now,
  open: startOpen = false,
  onDismiss,
  onOpenThread,
  onResume,
  onStopRun,
  onSafeMode,
  onStartNormally,
}: RecoveredViewProps) {
  const [open, setOpen] = useState(startOpen);
  const items = r.answers.length + r.drafts.length + r.runs.length;
  const listed = r.unclean && !r.dismissed && items > 0;
  const offered = r.safe_mode.offered && !r.dismissed;
  // UR2: "waiting on you", as a badge: it takes no bold move, so it is shown as it is.
  const grant = useClaim(
    listed || offered || r.disk_full
      ? {
          id: 'recovered',
          class: 'waiting',
          kind: 'badge',
          text: 'Something was recovered',
          how: 'a quiet row under the title bar',
        }
      : null,
  );
  if (!listed && !offered && !r.disk_full) return null;
  return (
    <section
      className="recovered"
      role="status"
      aria-label="What was recovered"
      data-attention={grant?.state}
    >
      {r.disk_full ? (
        <div className="recovered__row" data-state="disk-full">
          <p className="recovered__text">
            <strong>The disk is full, so NVX Ancile cannot save.</strong> Free some space (empty the Recycle
            Bin, remove large downloads). Nothing is half saved, and it saves again once there is room.
          </p>
        </div>
      ) : null}
      {listed ? (
        <div className="recovered__row" data-state="listed">
          <p className="recovered__text">
            <strong>NVX Ancile stopped unexpectedly.</strong> {summaryOf(r)}
          </p>
          <div className="recovered__actions">
            <Button type="button" size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {open ? 'Hide' : 'Review'}
            </Button>
            <Button type="button" variant="quiet" size="sm" onClick={onDismiss}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}
      {listed && open ? (
        <div className="recovered__lists">
          <List
            heading="Answers that were cut off"
            items={r.answers}
            row={(a) => (
              <li key={a.message_id} className="recovered__item">
                <span className="recovered__what">
                  {a.thread_title || 'Untitled thread'}
                  {a.preview ? `: ${a.preview}` : ''}
                </span>
                <span className="recovered__when">Interrupted at {whenLabel(a.at, now)}</span>
                <Button type="button" variant="quiet" onClick={() => onOpenThread?.(a.thread_id)}>
                  Open
                </Button>
              </li>
            )}
          />
          <List
            heading="Drafts that were kept"
            items={r.drafts}
            row={(d) => (
              <li key={`${d.thread_id}:${d.parent_id}`} className="recovered__item">
                <span className="recovered__what">
                  {d.thread_title || 'New thread'}
                  {d.preview ? `: ${d.preview}` : ''}
                </span>
                <span className="recovered__when">{whenLabel(d.at, now)}</span>
                <Button type="button" variant="quiet" onClick={() => onOpenThread?.(d.thread_id)}>
                  Open
                </Button>
              </li>
            )}
          />
          <List
            heading="Runs that wait for you"
            items={r.runs}
            row={(run) => (
              <li key={run.run_id} className="recovered__item">
                <span className="recovered__what">
                  {run.thread_title || 'A run'}
                  {run.effects_total
                    ? ` (had done ${plural(run.effects_total, 'thing', 'things')})`
                    : ' (had done nothing yet)'}
                </span>
                <span className="recovered__when">{whenLabel(run.at, now)}</span>
                <Button type="button" variant="quiet" onClick={() => onResume?.(run.run_id, run.thread_id)}>
                  Resume
                </Button>
                <Button type="button" variant="quiet" onClick={() => onStopRun?.(run.run_id)}>
                  Dismiss
                </Button>
              </li>
            )}
          />
        </div>
      ) : null}
      {offered ? (
        <div className="recovered__row" data-state="safe-offer">
          <p className="recovered__text">
            <strong>NVX Ancile stopped unexpectedly twice in ten minutes.</strong> Safe mode starts without
            engines, automations, extensions or custom CSS, so you can find the cause.
          </p>
          <div className="recovered__actions">
            <Button type="button" size="sm" onClick={onSafeMode}>
              Start in safe mode
            </Button>
            <Button type="button" variant="quiet" size="sm" onClick={onStartNormally}>
              Start normally
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** Connected: reads Core, and acts. */
export function RecoveredStrip() {
  const { data } = useRecovery();
  const navigate = useNavigate();
  if (!data) return null;
  const open = (threadId: string) => void navigate({ to: '/t/$threadId', params: { threadId } });
  return (
    <RecoveredView
      recovery={data}
      onDismiss={() => void dismissRecovery()}
      onOpenThread={open}
      onResume={(runId, threadId) =>
        void retryAfterReview(runId, false).then((r) => {
          // The resume check holds it back: its lines are in the thread, where a person reads them.
          if (r && !r.resumed && threadId) open(threadId);
          else void queryClient.invalidateQueries({ queryKey: RECOVERY_KEY });
        })
      }
      onStopRun={(runId) =>
        void stopRun(runId).then(() => queryClient.invalidateQueries({ queryKey: RECOVERY_KEY }))
      }
      onSafeMode={() =>
        void setSafeMode(true).then((ok) => {
          if (ok) location.assign('/?safe=1');
        })
      }
      onStartNormally={() => void dismissRecovery()}
    />
  );
}
