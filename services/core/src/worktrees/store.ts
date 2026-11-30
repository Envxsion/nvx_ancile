/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: the records
 *  Ref      |  packages/contracts/src/worktrees.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep one small file per worktree so a restart, a kill
 *           |  mid-write or a crash never loses which folder belongs
 *           |  to which run.
 *  How      |  <data>/worktrees/records/<id>.json, written to a temp
 *           |  name and renamed into place (atomic on one volume).
 *  Note     |  Paths in a record are device-only: they never go to a
 *           |  model, a log or a cloud service.
 * ------------------------------------------------------------------
 */

import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorktreeRecord } from './types';

/** A record written before a field existed reads as if it had its empty value. */
function withDefaults(r: Partial<WorktreeRecord>): WorktreeRecord {
  return {
    layout: { kind: 'split', on: null, why: '' },
    names: [],
    env: {},
    locks: [],
    overlaps: [],
    queue: null,
    checks: [],
    ...r,
  } as WorktreeRecord;
}

export class WorktreeStore {
  constructor(private readonly dataDir: string) {}

  /** Where worktrees live: never inside a project. */
  get root(): string {
    return join(this.dataDir, 'worktrees');
  }

  private get recordsDir(): string {
    return join(this.root, 'records');
  }

  /** Which records belong to a run, so a run's own lookup does not read every file (built once, kept up). */
  private byRun: Map<string, Set<string>> | null = null;

  private note(rec: WorktreeRecord): void {
    const ids = this.byRun?.get(rec.run_id) ?? new Set<string>();
    ids.add(rec.id);
    this.byRun?.set(rec.run_id, ids);
  }

  /** The records a run has, newest first. */
  async forRun(runId: string): Promise<WorktreeRecord[]> {
    if (!this.byRun) {
      this.byRun = new Map();
      for (const r of await this.all()) this.note(r);
    }
    const out: WorktreeRecord[] = [];
    for (const id of this.byRun.get(runId) ?? []) {
      const r = await this.get(id);
      if (r) out.push(r);
    }
    return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async put(rec: WorktreeRecord): Promise<void> {
    await mkdir(this.recordsDir, { recursive: true });
    const file = join(this.recordsDir, `${rec.id}.json`);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(rec));
    await rename(tmp, file);
    this.note(rec);
  }

  async get(id: string): Promise<WorktreeRecord | null> {
    if (!/^wt_[a-z0-9]{6,32}$/.test(id)) return null;
    try {
      return withDefaults(JSON.parse(await readFile(join(this.recordsDir, `${id}.json`), 'utf8')));
    } catch {
      return null;
    }
  }

  async all(): Promise<WorktreeRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.recordsDir);
    } catch {
      return [];
    }
    const out: WorktreeRecord[] = [];
    for (const n of names) {
      if (!n.endsWith('.json')) continue;
      const rec = await this.get(n.slice(0, -5));
      if (rec) out.push(rec);
    }
    return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async remove(id: string): Promise<void> {
    await rm(join(this.recordsDir, `${id}.json`), { force: true });
    for (const ids of this.byRun?.values() ?? []) ids.delete(id);
  }
}
