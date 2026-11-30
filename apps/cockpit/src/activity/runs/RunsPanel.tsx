/**
 * ------------------------------------------------------------------
 *  Title    |  Settings > Health > Activity > Runs
 *  Ref      |  ROADMAP.md RL1 section 6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The run ledger on screen: a list from GET /runs, the
 *           |  daily totals of older runs, and a run's record header
 *           |  when a row is opened.
 *  How      |  Loaded lazily by the Activity panel (its own chunk).
 *           |  Filters live in this component; the lists ask again
 *           |  when the bus says a ledger row moved (events.ts).
 *           |  Presentation mode names no notebook.
 * ------------------------------------------------------------------
 */

import type { RunLedgerRow } from '@nvx/contracts';
import { useEffect, useMemo, useState } from 'react';
import { useNotebooks } from '../../lib/data';
import { useFilters } from '../../lib/useFilters';
import { usePrefs } from '../../state/prefs';
import { ClearTaint } from './ClearTaint';
import { RunRecordDialog } from './RunRecord';
import { RunsView } from './RunsList';
import { flatten, type RunsFilters, useRunDays, useRunLedger } from './runsApi';

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export default function RunsPanel() {
  const [filters, setFilters] = useState<RunsFilters>({});
  const ledger = useRunLedger(filters);
  const { rows, totals, hasOlder, keptDays } = flatten(ledger.data?.pages);
  const days = useRunDays(filters, hasOlder);
  const notebooks = useNotebooks();
  const presenting = usePrefs((s) => s.prefs.layout.presentation);
  const { set } = useFilters();
  const now = useNow();
  const [open, setOpen] = useState<RunLedgerRow | null>(null);

  const models = useMemo(() => {
    const seen = new Set<string>(filters.model ? [filters.model] : []);
    for (const r of rows) for (const m of r.models) seen.add(m);
    return [...seen].sort();
  }, [rows, filters.model]);
  const choices = useMemo(
    () => (notebooks.data ?? []).map((n) => ({ id: n.id, title: n.title })),
    [notebooks.data],
  );

  const phase =
    ledger.isPending && !ledger.data ? 'loading' : ledger.isError && !ledger.data ? 'error' : 'ready';
  const nb = open?.notebook_id ? (choices.find((c) => c.id === open.notebook_id)?.title ?? null) : null;

  return (
    <>
      <RunsView
        phase={phase}
        error={ledger.error}
        away={ledger.isError && !!ledger.data}
        rows={rows}
        totals={totals}
        days={days.data?.days}
        hasOlder={hasOlder}
        keptDays={keptDays}
        filters={filters}
        onFilters={setFilters}
        notebooks={choices}
        models={models}
        presenting={presenting}
        more={ledger.hasNextPage}
        loadingMore={ledger.isFetchingNextPage}
        onMore={() => void ledger.fetchNextPage()}
        onOpen={setOpen}
        onRetry={() => void ledger.refetch()}
        now={now}
      />
      {open ? (
        <RunRecordDialog
          open
          onClose={() => setOpen(null)}
          row={open}
          presenting={presenting}
          notebookTitle={nb}
          now={now}
          clearTaint={(threadId) => <ClearTaint threadId={threadId} />}
          onOpenTrace={(id) => {
            setOpen(null);
            set({ tab: 'traces', trace: id });
          }}
          onShowAnswers={(parent) => {
            setOpen(null);
            setFilters({ parent });
          }}
        />
      ) : null}
    </>
  );
}
