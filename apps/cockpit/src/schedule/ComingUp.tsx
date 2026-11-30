/**
 * ------------------------------------------------------------------
 *  Title    |  Coming up
 *  Ref      |  packages/contracts/src/schedule.ts (ComingUp) · ROADMAP SD1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One list of what will run in the next 24 hours, from
 *           |  every scheduler: your automations, link checks, memory
 *           |  backups and node schedules. A node schedule the
 *           |  Controller could not be asked about is marked unknown;
 *           |  the rest are still true.
 *  How      |  ComingUp fetches /schedule/coming-up and draws it with
 *           |  ComingUpList, which takes the data as it comes so the
 *           |  gallery can show every state. The list refreshes when an
 *           |  automation changes (lib/events.ts), not on a timer.
 *  Note     |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { List, ListRow } from '@nvx/aperture';
import type { ComingUpItem, ComingUp as ComingUpSchema } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { LoadFailed } from '../ops/common';
import { Skeleton } from '../ui/primitives';
import { fetchComingUp } from './fetch';
import { placeName, timeOnly } from './format';
import { COMING_UP_KEY } from './keys';

export { COMING_UP_KEY } from './keys';

const SOURCE_WORD: Record<ComingUpItem['source'], string | null> = {
  automation: null,
  stale_check: 'Link check',
  backup: 'Backup',
  node_schedule: 'Node schedule',
};

/** "Today", "Tomorrow" or the weekday, for a run, in the zone the list is read in. */
function dayWord(run: Date, from: Date, zone: string, locale?: string): string {
  const key = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(d);
  if (key(run) === key(from)) return 'Today';
  if (key(run) === key(new Date(from.getTime() + 86_400_000))) return 'Tomorrow';
  return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: zone }).format(run);
}

/** The list as it is told, for every state the gallery shows. */
export function ComingUpList({ data, locale }: { data: ComingUpSchema; locale?: string }) {
  const from = new Date(data.from);
  return (
    <section className="coming" aria-labelledby="coming-up-h">
      <h3 className="admin__h" id="coming-up-h">
        Coming up
        <span className="coming__span mute"> in the next 24 hours</span>
      </h3>
      {data.items.length === 0 ? (
        <p className="mute coming__empty">Nothing is scheduled in the next 24 hours.</p>
      ) : (
        <List label="Coming up" bare className="coming__list">
          {data.items.map((i) => {
            const first = new Date(i.at);
            const source = SOURCE_WORD[i.source];
            return (
              <ListRow
                key={`${i.source}:${i.id}`}
                lead={
                  <span className="coming__when">
                    <strong>{timeOnly(first, i.zone, locale)}</strong>
                    <span className="mute"> {dayWord(first, from, data.zone, locale)}</span>
                  </span>
                }
                title={i.title}
                meta={[
                  source,
                  i.words,
                  i.count > 1 ? `${i.count - 1} more` : null,
                  i.zone !== data.zone ? `${placeName(i.zone)} time` : null,
                  i.note,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              />
            );
          })}
        </List>
      )}
      {data.unknown.map((u) => (
        <p key={`${u.source}:${u.reason}`} className="coming__unknown field__hint" role="status">
          {u.source === 'node_schedule' ? 'Node schedules: unknown. ' : ''}
          {u.reason}
        </p>
      ))}
    </section>
  );
}

export function ComingUp() {
  const q = useQuery({
    queryKey: COMING_UP_KEY,
    queryFn: fetchComingUp,
    staleTime: 30_000,
  });
  if (q.isPending) return <Skeleton lines={3} label="Loading what is coming up" />;
  if (q.isError && !q.data)
    return <LoadFailed error={q.error} what="Coming up" onRetry={() => void q.refetch()} />;
  return <ComingUpList data={q.data as ComingUpSchema} />;
}
