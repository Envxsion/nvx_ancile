/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: the service
 *  Ref      |  roadmap AB1 · packages/contracts/src/fleet.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read the sources, drop what the viewer dismissed, and
 *           |  build the board. Dismiss only what is over.
 *  How      |  `board(viewer, query)` reads the four sources at the
 *           |  moment of the request; nothing is cached, so an
 *           |  approval that arrived while the board was closed is on
 *           |  it the first time it is read. `dismiss` asks which of
 *           |  the runs are in Ended now, and keeps the rest.
 * ------------------------------------------------------------------
 */

import type { FleetBoard, FleetCard, FleetDismissResult, FleetQuery } from '@nvx/contracts';
import { FLEET_DONE_DAYS } from '@nvx/contracts';
import { buildBoard, cardOf, needsOf } from './board';
import type { FleetSources, FleetStore } from './types';

const DAY_MS = 86_400_000;
/** The most runs one request reads. */
export const FLEET_RUN_CAP = 1000;

export interface FleetDeps {
  sources: FleetSources;
  store: FleetStore;
  now?: () => number;
}

export class FleetService {
  constructor(readonly deps: FleetDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  async board(viewer: string, query: FleetQuery): Promise<FleetBoard> {
    const { sources, store } = this.deps;
    const [runs, approvals, questions, merges, sessions] = await Promise.all([
      sources.runs({ sinceMs: query.days * DAY_MS, cap: FLEET_RUN_CAP }),
      sources.approvals(),
      sources.questions(),
      sources.merges(),
      sources.sessions(),
    ]);
    const dismissed = await store.dismissed(
      viewer,
      runs.rows
        .filter((r) => ['succeeded', 'failed', 'cancelled'].includes(r.row.status))
        .map((r) => r.row.run_id),
    );
    return buildBoard(
      {
        runs: runs.rows,
        capped: runs.capped,
        approvals,
        questions,
        merges,
        sessions,
        dismissed,
        now: this.now(),
      },
      query,
    );
  }

  /** What one run is on the board now (for a notification), or null when it is not agent work or not known. */
  async cardFor(runId: string): Promise<FleetCard | null> {
    const { sources } = this.deps;
    const [rows, approvals, questions, merges] = await Promise.all([
      sources.byIds([runId]),
      sources.approvals(),
      sources.questions(),
      sources.merges(),
    ]);
    const r = rows[0];
    return r ? cardOf(r, needsOf({ approvals, questions, merges })) : null;
  }

  /** Ended for this viewer: only runs that are in Ended now. The rest are named, not an error. */
  async dismiss(viewer: string, runIds: readonly string[]): Promise<FleetDismissResult> {
    const { sources, store } = this.deps;
    const [rows, approvals, questions, merges] = await Promise.all([
      sources.byIds([...new Set(runIds)]),
      sources.approvals(),
      sources.questions(),
      sources.merges(),
    ]);
    const needs = needsOf({ approvals, questions, merges });
    const over = new Set<string>();
    for (const r of rows) if (cardOf(r, needs)?.column === 'done') over.add(r.row.run_id);
    const dismissed = [...new Set(runIds)].filter((id) => over.has(id));
    await store.dismiss(viewer, dismissed);
    return { dismissed, kept: [...new Set(runIds)].filter((id) => !over.has(id)) };
  }

  async restore(viewer: string, runIds: readonly string[]): Promise<void> {
    await this.deps.store.restore(viewer, runIds);
  }
}

export const DEFAULT_DONE_DAYS = FLEET_DONE_DAYS;
