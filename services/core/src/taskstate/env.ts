/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: where and on what a run worked
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (3.8) · HO2c
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Write down, without a model, the project folder, the
 *           |  engine and its version, and the models a run is working
 *           |  with, so a resume can tell that any of them has moved.
 *  How      |  `EnvCapture.capture(runId)` reads the world once per run
 *           |  (and again when what it reads changes) and appends
 *           |  `env.recorded` only when it differs from what the record
 *           |  already says. The worker calls it as a run takes a step,
 *           |  so a crash after that point leaves the environment on
 *           |  record.
 *  Note     |  A fault here is swallowed: the record is a mirror, and
 *           |  never stops a run.
 * ------------------------------------------------------------------
 */

import type { TaskState } from '@nvx/contracts';
import type { TaskRecorder } from './recorder';

export interface EnvFacts {
  folderPath: string | null;
  gitRoot: string | null;
  engine: string | null;
  engineVersion: string | null;
  models: string[];
}

export interface EnvCaptureDeps {
  recorder: Pick<TaskRecorder, 'mirrorEnv'>;
  /** What the record already says about the run (its own row). */
  current(runId: string): Promise<TaskState['env']>;
  /** What is true now for the run. Null: nothing to record (no thread, no run). */
  read(runId: string): Promise<EnvFacts | null>;
}

const same = (a: TaskState['env'], b: EnvFacts) =>
  !!a &&
  a.folder_path === b.folderPath &&
  a.git_root === b.gitRoot &&
  a.engine === b.engine &&
  a.engine_version === b.engineVersion &&
  a.models.join('\n') === b.models.join('\n');

export class EnvCapture {
  private readonly seen = new Map<string, string>();

  constructor(private readonly d: EnvCaptureDeps) {}

  /** Once per run as it starts working; `again` after it has settled, when the models it used are known. */
  async capture(runId: string, o: { again?: boolean } = {}): Promise<void> {
    if (!o.again && this.seen.has(runId)) return;
    try {
      const facts = await this.d.read(runId);
      if (!facts) return;
      const key = JSON.stringify(facts);
      if (this.seen.get(runId) === key) return;
      if (this.seen.size > 2000) this.seen.clear();
      this.seen.set(runId, key);
      if (same(await this.d.current(runId), facts)) return;
      await this.d.recorder.mirrorEnv(runId, facts);
    } catch {
      /* a mirror: never stops a run */
    }
  }
}
