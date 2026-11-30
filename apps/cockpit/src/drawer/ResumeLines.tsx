/**
 * ------------------------------------------------------------------
 *  Title    |  The lines of a resume check
 *  Ref      |  spec RL1 (3.8) · SB16 (HO2d)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show what a resume check found: each line says what
 *           |  differs and what to do. The Task tab's Resume and the
 *           |  thread's Retry after review show the same lines.
 *  How      |  Pure display. Nothing here changes anything; the
 *           |  buttons that act sit with their callers.
 *  Note     |  Small and in the entry on purpose: the thread notice
 *           |  uses it, and the Task tab is a lazy chunk.
 * ------------------------------------------------------------------
 */

import type { ResumeCheck } from '@nvx/contracts';
import { checkHeadline } from '../lib/handover';
import { Icon } from '../ui/Icon';

/** The lines of a resume check: what differs, and what to do about it. Nothing here changes anything. */
export function ResumeLines({ check }: { check: ResumeCheck }) {
  return (
    <div className="task__check" data-clear={check.clear || undefined}>
      <p className="task__check-head" role="status">
        <Icon name={check.clear ? 'check' : 'warn'} size={13} /> {checkHeadline(check)}
      </p>
      {check.lines.length ? (
        <ul className="task__list">
          {check.lines.map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines have no id; a check is read once, top to bottom
            <li key={i} className="task__check-line" data-severity={l.severity} data-code={l.code}>
              <p className="task__line">
                {l.code === 'may_have_run' ? (
                  <span className="task__flag" data-text="meta">
                    May have run
                  </span>
                ) : null}
                <span className="task__text">{l.text}</span>
              </p>
              <p className="task__todo" data-text="meta">
                {l.todo}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
