/**
 * ------------------------------------------------------------------
 *  Title    |  Export and import jobs
 *  Ref      |  0.2.0 row EX1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Run an export or an import in the background, one at a
 *           |  time, with progress, Cancel and a result the screen can
 *           |  show: where the folder went, what was left out, what was
 *           |  skipped and why.
 *  How      |  start*() answers a PortabilityJob at once and works on.
 *           |  The job is kept in memory (the newest 20): an export is
 *           |  a folder, so a restart loses only the progress bar. A
 *           |  second start while one runs is refused. Cancel stops at
 *           |  the next item and the exporter removes its folder.
 *  Note     |  stopAll() is what "Stop everything" calls.
 * ------------------------------------------------------------------
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AncileError,
  EMPTY_COUNTS,
  type ExportListing,
  type ExportRequest,
  type ImportCheck,
  type ImportRequest,
  type LeftOut,
  type PortabilityJob,
} from '@nvx/contracts';
import { ulid } from 'ulid';
import { Exporter, type ExporterDeps, type Progress } from './exporter';
import { Importer, type ImporterDeps } from './importer';
import type { Cancel } from './ports';

export class Cancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

const busy = () =>
  new AncileError({
    code: 'portability.busy',
    title: 'An export or import is already running',
    hint: 'Wait for it to finish, or cancel it, then start this one.',
    status: 409,
    errorClass: 'permanent',
  });

const notFound = () =>
  new AncileError({
    code: 'portability.job_not_found',
    title: 'That export or import is no longer listed',
    hint: 'Jobs are kept until NVX Ancile restarts. An export is still in its folder.',
    status: 404,
    errorClass: 'permanent',
  });

const KEEP = 20;

export type PortabilityDeps = ExporterDeps & ImporterDeps;

export class PortabilityService {
  private readonly jobs = new Map<string, { job: PortabilityJob; cancelled: boolean }>();
  private readonly exporter: Exporter;
  private readonly importer: Importer;

  constructor(private readonly d: PortabilityDeps) {
    this.exporter = new Exporter(d);
    this.importer = new Importer(d);
  }

  private running() {
    return [...this.jobs.values()].find((j) => j.job.status === 'running');
  }

  /** Is a job running (for Stop everything and for the polling rule). */
  active(): number {
    return this.running() ? 1 : 0;
  }

  stopAll(): number {
    const r = this.running();
    if (!r) return 0;
    r.cancelled = true;
    return 1;
  }

  private create(kind: 'export' | 'import', path: string | null) {
    if (this.running()) throw busy();
    const job: PortabilityJob = {
      id: `pjob_${ulid()}`,
      kind,
      status: 'running',
      phase: 'Starting',
      done: 0,
      total: 0,
      path,
      counts: { ...EMPTY_COUNTS },
      already_here: 0,
      left_out: [],
      skipped: [],
      error: null,
      started_at: (this.d.now?.() ?? new Date()).toISOString(),
      finished_at: null,
    };
    const slot = { job, cancelled: false };
    this.jobs.set(job.id, slot);
    while (this.jobs.size > KEEP) this.jobs.delete(this.jobs.keys().next().value as string);
    const cancel: Cancel = {
      check: () => {
        if (slot.cancelled) throw new Cancelled();
      },
    };
    return { slot, job, cancel };
  }

  private finish(slot: { job: PortabilityJob }, err: unknown) {
    const job = slot.job;
    job.finished_at = (this.d.now?.() ?? new Date()).toISOString();
    if (!err) {
      job.status = 'done';
      job.phase = 'Done';
      job.total = Math.max(job.total, job.done);
    } else if (err instanceof Cancelled) {
      job.status = 'cancelled';
      job.phase = 'Cancelled';
    } else {
      job.status = 'failed';
      job.phase = 'Stopped';
      job.error =
        err instanceof AncileError
          ? { code: err.code, title: err.title, hint: err.hint }
          : {
              code: 'portability.failed',
              title: `The ${job.kind} stopped because something went wrong`,
              hint: 'Nothing half-written was kept. Try again; if it keeps failing, open Settings, Health.',
            };
    }
  }

  startExport(req: ExportRequest): PortabilityJob {
    const { slot, job, cancel } = this.create('export', null);
    const progress: Progress = {
      phase: (l) => {
        job.phase = l;
      },
      total: (n) => {
        job.total = n;
      },
      tick: (by = 1) => {
        job.done += by;
      },
      count: (c) => {
        Object.assign(job.counts, c);
      },
    };
    void this.exporter
      .run(req, progress, cancel)
      .then((r) => {
        job.path = r.path;
        job.left_out = r.manifest.left_out;
        job.counts = r.manifest.counts;
        this.finish(slot, null);
      })
      .catch((err: unknown) => this.finish(slot, err));
    return job;
  }

  startImport(req: ImportRequest): PortabilityJob {
    const { slot, job, cancel } = this.create('import', this.importer.resolveRoot(req.path));
    const add = (k: keyof typeof job.counts) => {
      job.counts[k] += 1;
    };
    void this.importer
      .run(
        req.path,
        req.into_notebook_id,
        {
          phase: (l) => {
            job.phase = l;
          },
          total: (n) => {
            job.total = n;
          },
          tick: (by = 1) => {
            job.done += by;
          },
          add,
          addMessages: (n) => {
            job.counts.messages += n;
          },
          alreadyHere: () => {
            job.already_here += 1;
          },
          skipped: (s: LeftOut) => {
            job.skipped.push(s);
          },
        },
        cancel,
      )
      .then(() => this.finish(slot, null))
      .catch((err: unknown) => this.finish(slot, err));
    return job;
  }

  list(): PortabilityJob[] {
    return [...this.jobs.values()].map((s) => s.job).reverse();
  }

  get(id: string): PortabilityJob {
    const s = this.jobs.get(id);
    if (!s) throw notFound();
    return s.job;
  }

  cancel(id: string): PortabilityJob {
    const s = this.jobs.get(id);
    if (!s) throw notFound();
    if (s.job.status === 'running') s.cancelled = true;
    return s.job;
  }

  check(path: string): Promise<ImportCheck> {
    return this.importer.check(path);
  }

  /** The exports in the exports folder, newest first. A folder that is not whole is not listed. */
  async listExports(): Promise<ExportListing> {
    const folder = this.d.exportsDir;
    const items: ExportListing['items'] = [];
    for (const name of (await readdir(folder).catch(() => [])) as string[]) {
      if (name.endsWith('.partial')) continue;
      try {
        const m = JSON.parse(await readFile(join(folder, name, 'manifest.json'), 'utf8')) as {
          format?: string;
          created_at: string;
          scope: ExportListing['items'][number]['scope'];
          counts: ExportListing['items'][number]['counts'];
        };
        if (m.format !== 'ancile-export') continue;
        items.push({
          name,
          path: join(folder, name),
          created_at: m.created_at,
          scope: m.scope,
          counts: m.counts,
        });
      } catch {
        // not an export
      }
    }
    items.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return { folder, items };
  }
}
