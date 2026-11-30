/**
 * ------------------------------------------------------------------
 *  Title    |  Runs: data
 *  Ref      |  ROADMAP.md RL1 · docs/api.md (Runs ledger)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read the run ledger for Settings > Health > Activity >
 *           |  Runs: the newest runs a page at a time (GET /runs), and
 *           |  the daily totals older runs became (GET /runs/days).
 *  How      |  Two queries under the ['runs'] key, so the bus topic
 *           |  run.ledger.changed asks for both again. Filters are
 *           |  part of the key; a filter change starts at the top.
 * ------------------------------------------------------------------
 */

import type { LedgerKind, RunLedgerDays, RunLedgerPage, RunLedgerRow, RunStatus } from '@nvx/contracts';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';

export const RUNS_KEY = ['runs'] as const;

export interface RunsFilters {
  notebook?: string | undefined;
  model?: string | undefined;
  kind?: LedgerKind | undefined;
  status?: RunStatus | undefined;
  /** Only the runs this run started (an automation firing's answers). */
  parent?: string | undefined;
}

const PAGE = 50;

const qs = (f: RunsFilters, extra: Record<string, string> = {}) => {
  const p = new URLSearchParams(extra);
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  return p.toString();
};

/** The ledger, newest first, a page at a time. */
export function useRunLedger(filters: RunsFilters) {
  return useInfiniteQuery({
    queryKey: [...RUNS_KEY, 'list', filters],
    queryFn: ({ pageParam }) =>
      api.get<RunLedgerPage>(
        `/runs?${qs(filters, { limit: String(PAGE), ...(pageParam ? { cursor: pageParam } : {}) })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    staleTime: 5_000,
  });
}

/** Daily totals of runs older than the per-run window. Only asked for once the list has said they exist. */
export function useRunDays(filters: RunsFilters, enabled: boolean) {
  return useQuery({
    queryKey: [...RUNS_KEY, 'days', filters],
    queryFn: () =>
      api.get<RunLedgerDays>(
        `/runs/days?${qs({ ...filters, status: undefined, parent: undefined }, { limit: '60' })}`,
      ),
    enabled,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    staleTime: 30_000,
  });
}

/** All the rows loaded so far, the totals of the first page (they cover the whole filter), and whether more remain. */
export function flatten(pages: readonly RunLedgerPage[] | undefined): {
  rows: RunLedgerRow[];
  totals: RunLedgerPage['totals'] | undefined;
  hasOlder: boolean;
  keptDays: number;
} {
  const first = pages?.[0];
  return {
    rows: (pages ?? []).flatMap((p) => p.rows),
    totals: first?.totals,
    hasOlder: first?.has_older === true,
    keptDays: first?.kept_days ?? 90,
  };
}
