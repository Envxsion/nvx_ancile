/**
 * ------------------------------------------------------------------
 *  Title    |  Settings search results
 *  Ref      |  ST1 §5.6 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Plain-language results grouped by group, with each
 *           |  row's control live in the result, so a setting can be
 *           |  found and changed without leaving the search. With no
 *           |  match: "Nothing matches 'x'." and the closest rows.
 *  How      |  searchSettings (contracts, offline) ranks the rows.
 *           |  The best match pulses once as the results arrive.
 *           |  A question also offers the guide, because search never
 *           |  changes a setting by itself.
 * ------------------------------------------------------------------
 */

import {
  addressOf,
  groupById,
  type SettingEntry,
  type SettingGroupId,
} from '@nvx/contracts/settings-registry';
import { searchSettings } from '@nvx/contracts/settings-search';
import { Link } from '@tanstack/react-router';
import { useMemo } from 'react';
import { useProGilt } from '../../pro/gilt';
import { useUi } from '../../state/ui';
import { Icon } from '../../ui/Icon';
import { type RowFlags, SettingRow } from './SettingRow';

export function SearchResults({
  q,
  flags,
  onLeave,
}: {
  q: string;
  flags: Pick<RowFlags, 'away' | 'privateOpen'>;
  onLeave: () => void;
}) {
  const result = useMemo(() => searchSettings(q), [q]);
  // A Free build never lists a row only a Pro build has (Pro styling).
  const proBuild = useProGilt().build;
  const hits = useMemo(
    () => result.hits.filter((h) => proBuild || !h.entry.proBuildOnly),
    [result.hits, proBuild],
  );
  const setHelp = useUi((s) => s.setHelp);

  // Groups in the order of their best row.
  const groups = useMemo(() => {
    const order: SettingGroupId[] = [];
    const by = new Map<SettingGroupId, SettingEntry[]>();
    for (const h of hits) {
      if (!by.has(h.entry.group)) {
        by.set(h.entry.group, []);
        order.push(h.entry.group);
      }
      by.get(h.entry.group)?.push(h.entry);
    }
    return order.map((id) => ({ id, rows: by.get(id) ?? [] }));
  }, [hits]);

  const ask = result.question ? (
    <div className="st-ask">
      <Icon name="question" size={16} />
      <button type="button" className="st-tb" onClick={() => setHelp(true)}>
        Look in the guide: {q.trim()}
      </button>
    </div>
  ) : null;

  if (hits.length === 0)
    return (
      <div className="st-page st-results" data-state="none">
        <h2 className="st-results__head">Nothing matches “{q.trim()}”.</h2>
        {result.closest.length ? (
          <p className="st-nores">
            <span>Closest:</span>
            {result.closest.map(({ entry }) => (
              <Link
                key={entry.id}
                to="/settings/$group"
                params={{ group: entry.group }}
                hash={addressOf(entry)}
                className="st-tb"
                onClick={onLeave}
              >
                {entry.label}
              </Link>
            ))}
          </p>
        ) : null}
        {ask}
      </div>
    );

  return (
    <div className="st-page st-results" data-state="hits">
      <h2 className="st-results__head">Results for “{q.trim()}”</h2>
      {groups.map((g, gi) => (
        <section key={g.id} className="st-results__group" aria-label={groupById(g.id)?.label}>
          <div className="st-gn" data-text="meta">
            {groupById(g.id)?.label}
          </div>
          <div className="st-rows">
            {g.rows.map((e, i) => (
              <SettingRow
                key={e.id}
                entry={e}
                away={flags.away}
                privateOpen={flags.privateOpen}
                pulse={gi === 0 && i === 0}
                result
                crumb={e.level === 'essential' ? undefined : e.section}
              />
            ))}
          </div>
        </section>
      ))}
      {ask}
    </div>
  );
}
