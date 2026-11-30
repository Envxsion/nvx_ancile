/**
 * ------------------------------------------------------------------
 *  Title    |  Background jobs: the saved choices
 *  Ref      |  SK1 · contracts/src/jobs.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the model or tier the person chose for each
 *           |  background job, and answer routing at once (routing
 *           |  builds a chain without waiting on a database).
 *  How      |  One document under settings key `jobs.models`; only a
 *           |  job that was changed is in it. `load` reads it, `set`
 *           |  checks the choice is one the job accepts, writes it,
 *           |  and keeps the copy routing reads. Automatic removes the
 *           |  job from the document. A value that cannot be read, or
 *           |  that the job no longer accepts, reads as Automatic.
 *  Note     |  Held setting rows write through `set`, so a change from
 *           |  Settings, a script or an Undo goes the same way.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  formatJobChoice,
  JOB_AUTO,
  type JobChoice,
  type JobId,
  JobModelsDoc,
  jobAccepts,
  jobById,
  parseJobChoice,
} from '@nvx/contracts';
import type { SettingsStore } from '../settings';

export const JOBS_SETTING = 'jobs.models';

export class JobModels {
  private doc: JobModelsDoc = {};

  constructor(private readonly settings: SettingsStore) {}

  async load(): Promise<void> {
    const raw = await this.settings.get<unknown>(JOBS_SETTING);
    const parsed = JobModelsDoc.safeParse(raw ?? {});
    this.doc = parsed.success ? parsed.data : {};
  }

  /** What routing reads: the choice, or Automatic when none was made or the job does not accept it. */
  choice(job: JobId): JobChoice {
    const def = jobById(job);
    const c = parseJobChoice(this.doc[job]);
    return def && jobAccepts(def, c) ? c : { kind: 'auto' };
  }

  /** The stored string the row shows. */
  value(job: JobId): string {
    return formatJobChoice(this.choice(job));
  }

  /** A decision route or a web route chosen for a job, else null. */
  route(job: JobId): string | null {
    const c = this.choice(job);
    return c.kind === 'route' ? c.id : null;
  }

  async set(job: string, value: string): Promise<void> {
    const def = jobById(job);
    if (!def)
      throw new AncileError({
        code: 'jobs.unknown',
        title: 'There is no background job with that name',
        hint: 'Choose one of the jobs listed in Settings, Models, Background jobs.',
        status: 404,
        errorClass: 'permanent',
      });
    const c = parseJobChoice(value);
    // Anything but a well-formed choice the job accepts is refused, so a typo never silently means Automatic.
    if (formatJobChoice(c) !== value || !jobAccepts(def, c))
      throw new AncileError({
        code: 'jobs.bad_choice',
        title: `${def.label} cannot use that choice`,
        hint: `Choose Automatic${def.accepts.includes('tier') ? ', a tier' : ''}${def.accepts.includes('model') ? ' or a model' : ''}${def.accepts.includes('route') ? ' or a route' : ''}.`,
        status: 422,
        errorClass: 'permanent',
      });
    const next: JobModelsDoc = { ...this.doc };
    if (value === JOB_AUTO) delete next[def.id];
    else next[def.id] = value;
    await this.settings.set(JOBS_SETTING, Object.keys(next).length ? next : null);
    this.doc = next;
  }
}
