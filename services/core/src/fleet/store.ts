/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: what each viewer dismissed
 *  Ref      |  roadmap AB1 · migration 0105 (core.fleet_dismissed)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Ended is per viewer: pressing Dismiss clears a finished
 *           |  run for the person who pressed it, and for no one else.
 *  How      |  One row per (viewer, run). A viewer is the principal's
 *           |  user id (the one owner in the free build, each member in
 *           |  Teams). Rows older than 30 days are removed when someone
 *           |  dismisses, since the board shows Ended for 14 days at most.
 *           |  No content: ids only.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import type { FleetStore } from './types';

/** The board shows Ended for 14 days at most; a dismissal is kept twice that. */
const KEEP_DAYS = 30;

export class PgFleetStore implements FleetStore {
  constructor(
    private readonly sql: Sql,
    private readonly workspaceId: string,
  ) {}

  async dismissed(viewer: string, runIds: readonly string[]): Promise<Set<string>> {
    if (runIds.length === 0) return new Set();
    const rows = await this.sql<{ run_id: string }[]>`
      select run_id from core.fleet_dismissed
      where workspace_id = ${this.workspaceId} and viewer = ${viewer} and run_id in ${this.sql([...runIds])}`;
    return new Set(rows.map((r) => r.run_id));
  }

  async dismiss(viewer: string, runIds: readonly string[]): Promise<void> {
    if (runIds.length === 0) return;
    const rows = [...new Set(runIds)].map((run_id) => ({ workspace_id: this.workspaceId, viewer, run_id }));
    await this.sql`insert into core.fleet_dismissed ${this.sql(rows)} on conflict do nothing`;
    await this.sql`
      delete from core.fleet_dismissed
      where workspace_id = ${this.workspaceId} and dismissed_at < now() - ${KEEP_DAYS} * interval '1 day'`;
  }

  async restore(viewer: string, runIds: readonly string[]): Promise<void> {
    if (runIds.length === 0) return;
    await this.sql`
      delete from core.fleet_dismissed
      where workspace_id = ${this.workspaceId} and viewer = ${viewer} and run_id in ${this.sql([...runIds])}`;
  }
}

/** The same, with no database (tests). */
export class MemoryFleetStore implements FleetStore {
  readonly byViewer = new Map<string, Set<string>>();

  async dismissed(viewer: string, runIds: readonly string[]): Promise<Set<string>> {
    const mine = this.byViewer.get(viewer);
    return new Set(runIds.filter((r) => mine?.has(r)));
  }

  async dismiss(viewer: string, runIds: readonly string[]): Promise<void> {
    const mine = this.byViewer.get(viewer) ?? new Set<string>();
    for (const r of runIds) mine.add(r);
    this.byViewer.set(viewer, mine);
  }

  async restore(viewer: string, runIds: readonly string[]): Promise<void> {
    for (const r of runIds) this.byViewer.get(viewer)?.delete(r);
  }
}
