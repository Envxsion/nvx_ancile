/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: the writers that need no model
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (HO2a)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Record what happened to a run's work without asking a
 *           |  model: files a tool really changed (with hashes),
 *           |  approvals (read from approval_records), sources used,
 *           |  notes touched, memory proposed, and the steps the worker
 *           |  starts and settles.
 *  How      |  `TaskRecorder` finds a run's context once (thread,
 *           |  notebook, how private, the run before it) and appends
 *           |  through the log. The mirrors (`mirror*`, `syncApprovals`)
 *           |  never throw into a run: a fault is reported and the run
 *           |  goes on, because run_steps and approval_records are the
 *           |  records of truth. `step()` is the strict write-ahead: the
 *           |  "starting" event is durable before the effect runs, and
 *           |  if it cannot be written the effect does not run.
 *  Note     |  A step found "starting" with no "settled" is not run
 *           |  again here: it "may have run", and the caller is told so
 *           |  (a resume shows it and asks). A grant or an approval in
 *           |  the record is history: nothing here decides anything.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { AncileError, type ApprovalOutcome, type StateTrust, type TaskState } from '@nvx/contracts';
import { openSteps } from './fold';
import type { RunStateContext, TaskStateLog } from './store';

/** `sha256:<hex>` of bytes, the form file hashes take in the record. */
export function hashContent(bytes: Uint8Array | string): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/** Make a path relative to the project folder, with `/`. Returns null if it is not inside the folder. */
export function relativeToFolder(folder: string, file: string): string | null {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const f = norm(folder);
  const p = norm(file);
  // Windows and macOS compare paths without regard to case; the spelling kept is the file's own.
  const fold = process.platform === 'win32' || process.platform === 'darwin';
  const [a, b] = fold ? [f.toLowerCase(), p.toLowerCase()] : [f, p];
  if (!b.startsWith(`${a}/`)) return null;
  const rel = p.slice(f.length + 1);
  return rel.split('/').some((s) => s === '..' || s === '') ? null : rel;
}

export type ContextOf = (runId: string) => Promise<RunStateContext | null>;

export interface StepResult<T> {
  /** `ran`: the effect ran now. `replayed`: it had settled before; nothing ran. `may_have_run`: it started and never settled; nothing ran. */
  status: 'ran' | 'replayed' | 'may_have_run';
  value?: T;
}

export class TaskRecorder {
  constructor(
    private readonly log: TaskStateLog,
    private readonly contextOf: ContextOf,
    private readonly onFault: (runId: string, err: unknown) => void = () => undefined,
  ) {}

  private async ctx(runId: string): Promise<RunStateContext> {
    const c = await this.contextOf(runId);
    if (!c)
      throw new AncileError({
        code: 'task_state.no_run',
        title: 'There is no run to record task state for',
        hint: 'The run may have been deleted. Nothing was recorded.',
        status: 404,
        errorClass: 'permanent',
        context: { run_id: runId },
      });
    return c;
  }

  /** Append, never throwing: for mirrors of records that are kept elsewhere. Returns whether it was written. */
  private async mirror(
    runId: string,
    kind: string,
    payload: unknown,
    opts?: { cause?: string },
  ): Promise<boolean> {
    try {
      await this.log.append(await this.ctx(runId), {
        kind,
        payload,
        ...(opts?.cause && { cause: opts.cause }),
      });
      return true;
    } catch (err) {
      this.onFault(runId, err);
      return false;
    }
  }

  /** A tool changed (or proposed to change, or was refused a change to) a file. Hashes are of the bytes, never the text. */
  async mirrorFile(
    runId: string,
    f: {
      path: string;
      hashBefore: string | null;
      hashAfter: string | null;
      status: 'applied' | 'proposed' | 'declined' | 'reverted';
      callId?: string | null;
    },
  ) {
    // Windows and macOS keep one file under any capitals: a second spelling is the same file, and the record
    // keeps the spelling it was first given.
    let path = f.path;
    if (process.platform === 'win32' || process.platform === 'darwin') {
      try {
        // A run's first event has no row yet: the run before it on the branch holds the earlier spelling.
        const own = await this.log.get(runId);
        const base = own
          ? null
          : await this.contextOf(runId).then((c) => (c?.baseRunId ? this.log.get(c.baseRunId) : null));
        const known = (own ?? base)?.state.files.find((x) => x.path.toLowerCase() === f.path.toLowerCase());
        if (known) path = known.path;
      } catch {
        /* the append below reports a fault */
      }
    }
    return this.mirror(
      runId,
      'file.touched',
      {
        path,
        hash_before: f.hashBefore,
        hash_after: f.hashAfter,
        status: f.status,
        call_id: f.callId ?? null,
      },
      { cause: f.callId ? `call:${f.callId}` : undefined },
    );
  }

  /** Where and on what the run is working (HO2c): the folder, the engine and its version, the models. */
  mirrorEnv(
    runId: string,
    e: {
      folderPath: string | null;
      gitRoot: string | null;
      engine: string | null;
      engineVersion: string | null;
      models: string[];
    },
  ) {
    return this.mirror(runId, 'env.recorded', {
      folder_path: e.folderPath,
      git_root: e.gitRoot,
      engine: e.engine ? e.engine.slice(0, 40) : null,
      engine_version: e.engineVersion ? e.engineVersion.slice(0, 60) : null,
      models: e.models.slice(0, 8).map((m) => m.slice(0, 120)),
    });
  }

  /** Several events one turn's work made (taskstate/work.ts), in one write. Returns how many were written. */
  async mirrorWork(
    runId: string,
    events: readonly { kind: string; payload: unknown; trust?: StateTrust }[],
  ): Promise<number> {
    if (!events.length) return 0;
    try {
      await this.log.appendMany(
        await this.ctx(runId),
        events.map((e) => ({ kind: e.kind, payload: e.payload, ...(e.trust && { trust: e.trust }) })),
      );
      return events.length;
    } catch (err) {
      this.onFault(runId, err);
      return 0;
    }
  }

  mirrorSource(runId: string, id: string, version: string | null) {
    return this.mirror(runId, 'source.used', { id, version });
  }
  mirrorNote(runId: string, noteId: string, ref: string) {
    return this.mirror(runId, 'note.touched', { note_id: noteId, ref });
  }
  mirrorMemoryProposal(runId: string, proposalId: string) {
    return this.mirror(runId, 'memory.proposed', { proposal_id: proposalId });
  }
  mirrorApprovalOpened(runId: string, id: string, what: string) {
    return this.mirror(runId, 'approval.opened', { id, what }, { cause: `approval:${id}` });
  }
  mirrorApprovalSettled(runId: string, id: string, outcome: ApprovalOutcome) {
    return this.mirror(runId, 'approval.settled', { id, outcome }, { cause: `approval:${id}` });
  }

  /**
   * Bring the record up to date with approval_records (the append-only truth of who answered what): every
   * answered approval of the run that the state does not yet show is appended. Safe to call as often as you
   * like. Returns how many were added.
   */
  async syncApprovals(
    runId: string,
    records: readonly { approvalId: string; decision: string; what: string }[],
  ): Promise<number> {
    let added = 0;
    try {
      const row = await this.log.get(runId);
      const seen = new Map((row?.state.approvals ?? []).map((a) => [a.id, a.state]));
      for (const r of records) {
        const outcome = outcomeOf(r.decision);
        if (!outcome || seen.get(r.approvalId) === outcome) continue;
        if (!seen.has(r.approvalId)) {
          if (await this.mirrorApprovalOpened(runId, r.approvalId, r.what.slice(0, 200) || 'An approval'))
            added++;
        }
        if (await this.mirrorApprovalSettled(runId, r.approvalId, outcome)) added++;
        seen.set(r.approvalId, outcome);
        // What you answered is a decision you made: it joins the record in your name.
        if (outcome === 'allowed' || outcome === 'denied')
          added += await this.mirrorWork(runId, [
            {
              kind: 'decision.made',
              payload: {
                // The person's own answer words (Approve once, Decline). Records from before 1 Dec say
                // "Allowed:", and permissions/auto/sources.ts still reads them.
                what: `${outcome === 'allowed' ? 'Approved' : 'Declined'}: ${r.what.replace(/\s+/g, ' ').trim().slice(0, 250)}`,
                why: 'You answered the approval.',
              },
              // The act is the person's, the wording is a model's: not believed as their words (QF15f).
              trust: 'person_inferred',
            },
          ]);
      }
    } catch (err) {
      this.onFault(runId, err);
    }
    return added;
  }

  /**
   * Run one effect with its "starting" mark durable first. Strict: if the mark cannot be written the effect
   * does not run. A key that already settled is replayed (not run); a key that started and never settled is
   * left alone and reported as "may have run", for a person to decide.
   */
  async step<T>(
    runId: string,
    s: { step: number; key: string; tool?: string | null },
    effect: () => Promise<T>,
  ): Promise<StepResult<T>> {
    const c = await this.ctx(runId);
    const prior = (await this.log.get(runId))?.state.steps.find((x) => x.key === s.key);
    if (prior?.state === 'settled' && prior.outcome === 'ok') return { status: 'replayed' };
    if (prior?.state === 'open') return { status: 'may_have_run' };
    await this.log.append(c, {
      kind: 'step.starting',
      payload: { step: s.step, key: s.key, tool: s.tool ?? null },
    });
    let value: T;
    try {
      value = await effect();
    } catch (err) {
      await this.log.append(c, {
        kind: 'step.settled',
        payload: { step: s.step, key: s.key, outcome: 'failed' },
      });
      throw err;
    }
    await this.log.append(c, { kind: 'step.settled', payload: { step: s.step, key: s.key, outcome: 'ok' } });
    return { status: 'ran', value };
  }

  /** Mirror of the worker's own step bookkeeping (run_steps is the gate; this is the record beside it). */
  mirrorStepStarting(runId: string, step: number, key: string, tool: string | null) {
    return this.mirror(runId, 'step.starting', { step, key, tool: tool ? tool.slice(0, 80) : null });
  }
  mirrorStepSettled(runId: string, step: number, key: string, outcome: 'ok' | 'failed' | 'skipped') {
    return this.mirror(runId, 'step.settled', { step, key, outcome });
  }

  /** The steps of a run that may have run: started, never settled. */
  async mayHaveRun(runId: string): Promise<TaskState['steps']> {
    const row = await this.log.get(runId);
    return row ? openSteps(row.state) : [];
  }
}

function outcomeOf(decision: string): ApprovalOutcome | null {
  switch (decision) {
    case 'approved':
    case 'allowed':
    case 'allow':
      return 'allowed';
    case 'denied':
    case 'deny':
      return 'denied';
    case 'cancelled':
      return 'cancelled';
    case 'expired':
      return 'expired';
    default:
      return null;
  }
}
