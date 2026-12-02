/**
 * ------------------------------------------------------------------
 *  Title    |  What Auto decided
 *  Ref      |  plan row AZ1 · docs/auto-mode.md · the morning notice
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Auto never asks, so this is where its decisions are
 *           |  read: what it did, what it declined and what it refused
 *           |  as a hard stop, why, and which of them the run's Undo
 *           |  can still put back.
 *  How      |  GET /permissions/auto/summary (the last day). It draws
 *           |  nothing at all when Auto settled nothing, and otherwise
 *           |  one closed disclosure with a count; the lines are inside.
 *  Note     |  QU1: no always-visible words beyond the closed line, and
 *           |  only when there is something to read. The morning
 *           |  notice links here.
 * ------------------------------------------------------------------
 */

import type { AutoSummary, AutoSummaryItem } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useUi } from '../state/ui';

const GROUPS: { key: AutoSummaryItem['settled']; title: string }[] = [
  { key: 'acted', title: 'Done' },
  { key: 'declined', title: 'Declined' },
  { key: 'refused', title: 'Refused' },
];

const total = (s: AutoSummary) => s.counts.acted + s.counts.declined + s.counts.refused;

/** The disclosure, from what was read (the stories draw this on its own). */
export function AutoDecidedView({ summary }: { summary: AutoSummary }) {
  if (total(summary) === 0) return null;
  const n = total(summary);
  return (
    <details className="auto-decided">
      <summary>{`What Auto decided (${n})`}</summary>
      {GROUPS.map((g) => {
        const rows = summary.items.filter((i) => i.settled === g.key);
        if (rows.length === 0) return null;
        return (
          <section key={g.key} className="auto-decided__group" aria-label={g.title}>
            <h3>{`${g.title} (${rows.length})`}</h3>
            <ul>
              {rows.map((i) => (
                <li key={i.id} className="auto-decided__row">
                  <code className="auto-decided__what">{i.what}</code>
                  <span className="auto-decided__why">{i.why}</span>
                  {i.undoable ? (
                    <span className="auto-decided__undo mute">Undo is on the run’s card.</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </details>
  );
}

/** Settings › Privacy and permissions, under Auto review: closed, and absent until Auto has decided something. */
export function AutoDecided() {
  const demo = useUi((s) => s.demo);
  const view = useQuery({
    queryKey: ['auto', 'summary'],
    queryFn: () => api.get<AutoSummary>('/permissions/auto/summary'),
    enabled: !demo,
    staleTime: 60_000,
  });
  if (!view.data) return null;
  return <AutoDecidedView summary={view.data} />;
}
