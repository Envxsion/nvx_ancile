// biome-ignore-all lint/a11y: rows and marks that can be pointed at are reachable by keyboard on purpose (each reads itself aloud); none is a widget
// biome-ignore-all lint/suspicious/noArrayIndexKey: the position on an axis, or in a window of rows, is the identity
/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: timeline
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.3, §3.4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Order and duration: what a run did, step by step, and
 *           |  how long each step took, on one shared scale.
 *  How      |  A list, one step a row: its words, a track with a bar
 *           |  from when it started to when it ended (a moment with no
 *           |  end is a tick), and how long it took. The scale runs
 *           |  from the first start to the last end, so a long step
 *           |  looks long. How a step ended is a word beside the mark
 *           |  ("Failed", "Waiting"), never only a colour. Times are
 *           |  12-hour. Each row can be reached by the keyboard and
 *           |  says itself.
 *  Note     |  Step labels are Ancile's own words; a tool step names
 *           |  the tool and nothing it was given or returned.
 * ------------------------------------------------------------------
 */

import { duration, type EventsData, type ViewResult } from '@nvx/contracts';
import { useSurfaceValue } from '../processor';
import { ViewFoot } from './Chart';
import type { KindProps } from './types';
import { ViewWait } from './ViewWait';

const STATUS_WORD: Record<string, string> = {
  failed: 'Failed',
  waiting: 'Waiting',
  skipped: 'Skipped',
  running: 'Running',
};

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

/** Each event's place on a 0 to 100 track, from the first start to the last end. */
export function place(events: EventsData['events']): { left: number; width: number; ms: number | null }[] {
  const starts = events.map((e) => Date.parse(e.at)).filter((t) => !Number.isNaN(t));
  const ends = events
    .map((e) => (e.end ? Date.parse(e.end) : Date.parse(e.at)))
    .filter((t) => !Number.isNaN(t));
  const t0 = Math.min(...starts);
  const t1 = Math.max(...ends, ...starts);
  const span = Math.max(1, t1 - t0);
  return events.map((e) => {
    const a = Date.parse(e.at);
    const b = e.end ? Date.parse(e.end) : a;
    if (Number.isNaN(a)) return { left: 0, width: 0, ms: null };
    return {
      left: Math.min(((a - t0) / span) * 100, 100 - Math.max(1.5, ((b - a) / span) * 100)),
      width: Math.max(1.5, ((b - a) / span) * 100),
      ms: e.end && !Number.isNaN(b) ? b - a : null,
    };
  });
}

export function Timeline({ p, view }: KindProps) {
  const root = (p.root ?? {}) as unknown as { note?: string };
  const result = useSurfaceValue<ViewResult | null>(p, '/data');
  if (result?.data.shape !== 'events') return <ViewWait view={view} height={150} kind="timeline" />;
  const events = result.data.events;
  if (events.length === 0)
    return (
      <div className="sf-tl">
        <p className="sf__ask">{result.headline}</p>
        <p className="sf__state">Nothing happened in this run yet.</p>
      </div>
    );
  const at = place(events);
  return (
    <div className="sf-tl">
      <p className="sf__ask">{result.headline}</p>
      <ol className="sf-tl__list">
        {events.map((e, i) => {
          const pos = at[i] ?? { left: 0, width: 0, ms: null };
          const word = e.status ? STATUS_WORD[e.status] : undefined;
          return (
            <li
              key={e.id}
              className="sf-tl__row"
              data-row
              tabIndex={0}
              data-status={e.status}
              aria-label={`${e.label}${pos.ms !== null ? `, ${duration(pos.ms)}` : ''}${word ? `, ${word.toLowerCase()}` : ''}, at ${clock(e.at)}`}
            >
              {/* The rail's marker: a shape for how the step ended (a dot, a diamond, a ring), not only a colour. */}
              <span className="sf-tl__node" data-status={e.status} aria-hidden="true" />
              <span className="sf-tl__label" title={e.label}>
                <span className="sf-tl__name">{e.label}</span>
                {word ? <span className="sf-tl__status">{` · ${word}`}</span> : null}
              </span>
              <svg
                className="sf-tl__track"
                viewBox="0 0 100 10"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <line className="sf-tl__rail" x1="0" x2="100" y1="5" y2="5" />
                <rect
                  className="sf-tl__bar"
                  x={pos.left}
                  y="1"
                  width={Math.min(pos.width, 100 - pos.left)}
                  height="8"
                  data-status={e.status}
                />
              </svg>
              <span className="sf-tl__time" data-num>
                {pos.ms !== null ? duration(pos.ms) : clock(e.at)}
              </span>
            </li>
          );
        })}
      </ol>
      {root.note ? (
        <p className="sf__note">
          <span className="sf-by">The model adds: </span>
          {root.note}
        </p>
      ) : null}
      <ViewFoot view={view} result={result} />
    </div>
  );
}
