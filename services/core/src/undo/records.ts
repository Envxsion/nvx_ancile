/**
 * ------------------------------------------------------------------
 *  Title    |  Undo's small records: one per run, one per undo
 *  Ref      |  spec LB5 (item 3) · service.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Remember, for each run, the folders it checkpointed (the
 *           |  baseline commit and each step's commit), what it did
 *           |  that Undo cannot put back, and for each undo the
 *           |  checkpoints Redo returns to.
 *  How      |  A JSON file each under <data>/undo/runs/ and
 *           |  <data>/undo/records/, written whole to a temporary file
 *           |  and renamed, so a crash never leaves half a record. Runs
 *           |  are kept in memory once read; writes to one run are
 *           |  chained so they land in order.
 *  Note     |  The commits themselves are in the shadow store; these
 *           |  files only say which belong to which run and step.
 * ------------------------------------------------------------------
 */

import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { logFor } from '../obs/logger';
import type { RunRec, UndoRecord } from './types';

const log = logFor('undo');

export class Records {
  private readonly runs = new Map<string, RunRec>();
  private loaded = false;
  private readonly writing = new Map<string, Promise<unknown>>();
  private undoList: Map<string, UndoRecord> | null = null;

  constructor(private readonly root: string) {}

  private runFile = (id: string) => join(this.root, 'runs', `${id}.json`);
  private recFile = (id: string) => join(this.root, 'records', `${id}.json`);

  private async writeJson(path: string, value: unknown): Promise<void> {
    await mkdir(join(path, '..'), { recursive: true });
    const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, JSON.stringify(value));
    await rename(tmp, path);
  }

  /** Every run on disk, read once. */
  async all(): Promise<RunRec[]> {
    if (!this.loaded) {
      this.loaded = true;
      for (const f of await readdir(join(this.root, 'runs')).catch(() => [] as string[])) {
        if (!f.endsWith('.json')) continue;
        try {
          const r = JSON.parse(await readFile(join(this.root, 'runs', f), 'utf8')) as RunRec;
          if (!this.runs.has(r.runId)) this.runs.set(r.runId, r);
        } catch {
          // a half-written record: ignore it
        }
      }
    }
    return [...this.runs.values()];
  }

  async run(runId: string): Promise<RunRec | undefined> {
    const hit = this.runs.get(runId);
    if (hit) return hit;
    try {
      const r = JSON.parse(await readFile(this.runFile(runId), 'utf8')) as RunRec;
      this.runs.set(runId, r);
      return r;
    } catch {
      return undefined;
    }
  }

  put(r: RunRec): void {
    this.runs.set(r.runId, r);
  }

  save(r: RunRec): Promise<void> {
    const prev = this.writing.get(r.runId) ?? Promise.resolve();
    // A failed write must not stop the run: the record stays in memory. It is told, so a lost Undo after a
    // restart can be traced to this run. Undo has no notice path to the person today; the log is the only trace.
    const next = prev
      .then(() => this.writeJson(this.runFile(r.runId), r))
      .catch((err: unknown) => {
        log.warn(
          { err: err instanceof Error ? err.message : String(err), run_id: r.runId },
          'could not save the undo record for a run, so Undo for it may be lost after a restart',
        );
      });
    this.writing.set(r.runId, next);
    return next;
  }

  async undo(id: string): Promise<UndoRecord | undefined> {
    try {
      return JSON.parse(await readFile(this.recFile(id), 'utf8')) as UndoRecord;
    } catch {
      return undefined;
    }
  }

  async saveUndo(rec: UndoRecord): Promise<void> {
    await this.writeJson(this.recFile(rec.id), rec);
    (await this.undoMap()).set(rec.id, rec);
  }

  private async undoMap(): Promise<Map<string, UndoRecord>> {
    if (!this.undoList) {
      const m = new Map<string, UndoRecord>();
      for (const f of await readdir(join(this.root, 'records')).catch(() => [] as string[])) {
        const rec = await this.undo(f.replace(/\.json$/, ''));
        if (rec) m.set(rec.id, rec);
      }
      this.undoList = m;
    }
    return this.undoList;
  }

  /** Every undo, read from disk once. */
  async undos(): Promise<UndoRecord[]> {
    return [...(await this.undoMap()).values()];
  }

  /** The records of runs and undos older than the cutoff go with the checkpoints they pointed at. */
  async forgetBefore(cutoff: number): Promise<void> {
    for (const r of await this.all()) {
      if (r.startedAt >= cutoff) continue;
      this.runs.delete(r.runId);
      await rm(this.runFile(r.runId), { force: true }).catch(() => undefined);
    }
    const map = await this.undoMap();
    for (const rec of [...map.values()])
      if (rec.at < cutoff) {
        map.delete(rec.id);
        await rm(this.recFile(rec.id), { force: true }).catch(() => undefined);
      }
  }
}
