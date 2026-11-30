/**
 * ------------------------------------------------------------------
 *  Title    |  Resume check: reality wins
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (3.8, 7) · HO2c
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Before a run carries on (after a crash, an interruption,
 *           |  a restart or "Retry after review"), look at the world it
 *           |  worked in and say, line by line, what is no longer the
 *           |  same and what to do about it. A run that was cut off
 *           |  after it had caused something never retries by itself
 *           |  (GR14): this check is where the person reviews it.
 *  How      |  `ResumeService.check` reads the run's record and asks
 *           |  the world: is anything else writing in the thread, is an
 *           |  approval open, is the project folder the one it was (id
 *           |  and path), is the engine the same version, does every
 *           |  applied file still hash to the recorded bytes, is each
 *           |  note's last commit the recorded one, are the models still
 *           |  there. A step that started and never settled shows as
 *           |  "may have run" and is put through the permission gate
 *           |  again on its real arguments (`makeStepRegater`). The
 *           |  result is written to the record as `resume.checked`.
 *           |  `resume` puts an interrupted run back in the queue only
 *           |  when nothing blocks and the person has read what asks.
 *  Note     |  Nothing is patched: no file is rewritten, no hash in the
 *           |  record is replaced, no folder is guessed. A grant or an
 *           |  approval in the record is history; it never lets a step
 *           |  skip the gate. A fault in one question becomes a line
 *           |  that says it could not be checked, never a pass.
 * ------------------------------------------------------------------
 */

import { resolve, sep } from 'node:path';
import {
  AncileError,
  type ResumeCheck,
  type ResumeLine,
  type ResumeResult,
  type ResumeStepGate,
  type TaskState,
} from '@nvx/contracts';
import type { DecisionResult } from '../permissions/decide';
import type { GateRequest } from '../permissions/gate';
import { openSteps } from './fold';
import { hashContent } from './recorder';
import type { RunStateContext, TaskStateLog } from './store';

/** What the check needs to know about a run. */
export interface ResumeRun {
  id: string;
  status: string;
  kind: string;
  threadId: string | null;
  traceId: string;
}

/** A step as run_steps holds it: the real tool and arguments. */
export interface ResumeStepRecord {
  seq: number;
  kind: string;
  status: string;
  input: unknown;
}

export interface ResumeDeps {
  log: TaskStateLog;
  run(id: string): Promise<ResumeRun | undefined>;
  /** The state of the run, as the thread's branch has it (the run's own row first). */
  context(runId: string): Promise<RunStateContext | null>;
  /** Other live runs in the thread (not this one). */
  otherLiveRuns(threadId: string, exceptRunId: string): Promise<number>;
  openApprovals(runId: string): Promise<number>;
  /** The thread's project folder now; null when it has none. */
  folderNow(threadId: string): Promise<{ path: string; ready: boolean; git_root: string | null } | null>;
  notebookOf(threadId: string): Promise<string | null>;
  /** The version of an engine now (Claude Code's CLI); undefined for an engine with no version to compare. */
  engineVersion(engine: string): Promise<string | null | undefined>;
  /** Folders to look for the run's files in, most likely first. */
  roots(threadId: string): Promise<string[]>;
  readFile(abs: string): Promise<Uint8Array | null>;
  /** The last commit that touched a note, or null when the note is gone. */
  noteHead(noteId: string): Promise<string | null>;
  /** Which of these models cannot be used now. */
  modelsMissing(models: string[]): Promise<string[]>;
  steps(runId: string): Promise<ResumeStepRecord[]>;
  /** The models the ledger says the run used, besides the record's own list. */
  modelsOf?(runId: string): Promise<string[]>;
  /** Put one step through the gate again, on its real arguments. */
  regate(a: {
    run: ResumeRun;
    tool: string;
    args: unknown;
    seq: number;
  }): Promise<{ outcome: ResumeStepGate['outcome']; reason: string | null }>;
  /** The worker's "Retry after review". False when the run is not interrupted. */
  retry(runId: string): Promise<boolean>;
  now?: () => Date;
}

const FOLD = process.platform === 'win32' || process.platform === 'darwin';
const same = (a: string, b: string) => {
  const n = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  return FOLD ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};

const MAX_FILES = 200;
/** A full commit and its short form are the same commit. */
const sameCommit = (a: string, b: string) =>
  a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));

/** `permissions/decide` for a recorded step: the tool's real action and resource, now. Never reads a grant from a record. */
export function makeStepRegater(d: {
  gate: { check(req: GateRequest): Promise<DecisionResult> };
  tool(
    name: string,
  ):
    | { action: string; tier: GateRequest['toolTier']; destructive: boolean; resource(args: unknown): string }
    | undefined;
  userId: string;
  principal: string;
  scopeOf(run: ResumeRun): Promise<GateRequest['scope']>;
}): ResumeDeps['regate'] {
  return async ({ run, tool, args, seq }) => {
    const spec = d.tool(tool);
    if (!spec) return { outcome: 'deny', reason: 'That tool is not available now.' };
    let resource: string;
    try {
      resource = spec.resource(args);
    } catch {
      return { outcome: 'deny', reason: 'Its arguments no longer make sense for the tool.' };
    }
    const decision = await d.gate.check({
      userId: d.userId,
      principal: d.principal,
      action: spec.action,
      resource,
      toolTier: spec.tier,
      destructive: spec.destructive,
      scope: await d.scopeOf(run),
      runId: run.id,
      traceId: run.traceId,
      tool,
      args,
      callId: `resume:${run.id}:${seq}`,
    });
    if (decision.outcome === 'allow') return { outcome: 'allow', reason: null };
    if (decision.outcome === 'deny') return { outcome: 'deny', reason: decision.reason };
    return { outcome: 'ask', reason: decision.reason ?? null };
  };
}

export const notResumable = (status: string): AncileError =>
  new AncileError({
    code: 'run.resume_mismatch',
    title: 'This run cannot carry on yet',
    hint:
      status === 'interrupted'
        ? 'Read the lines in the resume check and deal with the ones that block, then try again.'
        : 'Only a run that was interrupted can be resumed. Start a new turn to carry on the work.',
    status: 409,
    errorClass: 'permanent',
    context: { status },
  });

export class ResumeService {
  constructor(private readonly d: ResumeDeps) {}

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  /**
   * Ask the world what changed since the run's record was made. Always writes `resume.checked` to the record
   * when the run has one; never changes anything else.
   */
  async check(runId: string, o: { asInterrupted?: boolean } = {}): Promise<ResumeCheck> {
    const found = await this.d.run(runId);
    // SB16: before Core puts a run back by itself the run still says `running` (its lease just ran out); the
    // check asks the same questions it would of an interrupted run.
    const run = found && o.asInterrupted ? { ...found, status: 'interrupted' } : found;
    if (!run) {
      throw new AncileError({
        code: 'run.not_found',
        title: 'That run is not here',
        hint: 'It may have been deleted with its thread.',
        status: 404,
        errorClass: 'permanent',
      });
    }
    const ctx = await this.d.context(runId);
    const row = ctx ? await this.d.log.get(runId) : null;
    const state = row?.state ?? null;
    const lines: ResumeLine[] = [];
    const add = (l: ResumeLine) => lines.push(l);
    const unchecked = (what: string, err: unknown) =>
      add({
        code: 'no_record',
        severity: 'asks',
        text: `${what} could not be checked (${(err as Error)?.message ?? 'a fault'}).`,
        todo: 'Look at it yourself before you carry on.',
        subject: null,
      });

    // 1. Nothing writing in the thread.
    if (run.threadId) {
      try {
        if ((await this.d.otherLiveRuns(run.threadId, runId)) > 0)
          add({
            code: 'thread_busy',
            severity: 'blocks',
            text: 'Something else is writing in this thread right now.',
            todo: 'Stop it or wait for it to finish, then resume.',
            subject: null,
          });
      } catch (e) {
        unchecked('Whether the thread is busy', e);
      }
    }
    if (['running', 'queued'].includes(run.status))
      add({
        code: 'not_resumable',
        severity: 'blocks',
        text: 'This run is still working.',
        todo: 'Wait for it, or stop it first.',
        subject: null,
      });

    // 2. No approval open.
    try {
      const open = await this.d.openApprovals(runId);
      if (open > 0)
        add({
          code: 'approval_open',
          severity: 'blocks',
          text: open === 1 ? 'An approval is still open.' : `${open} approvals are still open.`,
          todo: 'Answer or dismiss it first. A yes given earlier does not carry over.',
          subject: null,
        });
    } catch (e) {
      unchecked('Whether an approval is open', e);
    }

    let needsFolder = false;
    if (!state) {
      add({
        code: 'no_record',
        severity: 'asks',
        text: 'This run has no task record, so only the questions about the thread could be checked.',
        todo: 'Carry on only if you know what it had done.',
        subject: null,
      });
    } else {
      // 3. The project folder: id (the notebook that owns it) and path.
      if (run.threadId && (state.env || ctx)) {
        try {
          const now = await this.d.folderNow(run.threadId);
          const notebook = await this.d.notebookOf(run.threadId);
          if (ctx && ctx.notebookId !== notebook)
            add({
              code: 'folder_changed',
              severity: 'blocks',
              text: 'This thread now belongs to another notebook than the run did.',
              todo: 'Move it back, or start a new turn instead of resuming.',
              subject: null,
            });
          const was = state.env?.folder_path ?? null;
          if (was) {
            if (!now?.ready) {
              needsFolder = true;
              add({
                code: 'folder_gone',
                severity: 'blocks',
                text: `The project folder is gone or cannot be read: ${was}.`,
                todo: 'Choose the folder again in the notebook. Nothing is guessed.',
                subject: was,
              });
            } else if (!same(was, now.path)) {
              needsFolder = true;
              add({
                code: 'folder_moved',
                severity: 'blocks',
                text: `The project folder was ${was} and is now ${now.path}.`,
                todo: 'Point the notebook back at the folder the run used, or start a new turn.',
                subject: was,
              });
            }
          }
        } catch (e) {
          unchecked('The project folder', e);
        }
      }

      // 4. The engine, same version.
      const env = state.env;
      if (env?.engine && env.engine_version) {
        try {
          const now = await this.d.engineVersion(env.engine);
          if (now !== undefined && now !== env.engine_version)
            add({
              code: 'engine_version',
              severity: 'asks',
              text: `${env.engine} was ${env.engine_version} and is now ${now ?? 'not installed'}.`,
              todo: 'A newer engine may behave differently. Carry on if you are happy with that.',
              subject: env.engine,
            });
        } catch (e) {
          unchecked('The engine version', e);
        }
      }

      // 5. Every applied file still hashes to the recorded bytes. The disk wins; the record is not touched.
      if (run.threadId) await this.files(run.threadId, state, add);

      // 6. Each note's last commit equals the recorded one.
      for (const n of state.notes) {
        try {
          const head = await this.d.noteHead(n.note_id);
          if (head === null)
            add({
              code: 'note_head',
              severity: 'asks',
              text: `The note ${n.note_id} is gone.`,
              todo: 'Restore it from the notes history if you need it.',
              subject: n.note_id,
            });
          else if (!sameCommit(head, n.ref))
            add({
              code: 'note_head',
              severity: 'asks',
              text: `The note ${n.note_id} changed since the run (it was at ${n.ref.slice(0, 8)}, it is at ${head.slice(0, 8)}).`,
              todo: 'Read the note again before the run builds on it.',
              subject: n.note_id,
            });
        } catch (e) {
          unchecked(`The note ${n.note_id}`, e);
        }
      }

      // 7. The models are still there.
      const models = [
        ...new Set([...(env?.models ?? []), ...((await this.d.modelsOf?.(runId).catch(() => [])) ?? [])]),
      ];
      if (models.length) {
        try {
          for (const m of await this.d.modelsMissing(models))
            add({
              code: 'model_gone',
              severity: 'asks',
              text: `The model ${m} is not available now.`,
              todo: 'Pick another model when you continue, or switch the model back on.',
              subject: m,
            });
        } catch (e) {
          unchecked('The models', e);
        }
      }
    }

    // 8. Steps that started and never settled may have run. Each goes back through the gate.
    const may = state ? openSteps(state) : [];
    const regated: ResumeStepGate[] = [];
    let recorded: ResumeStepRecord[] = [];
    try {
      recorded = await this.d.steps(runId);
    } catch (e) {
      unchecked('The steps', e);
    }
    for (const s of may) {
      const tool = s.tool ?? 'a step';
      add({
        code: 'may_have_run',
        severity: 'asks',
        text: `Step ${s.step} (${tool}) may have run before the run stopped.`,
        todo: 'Check its result. It will not run again unless you ask for it.',
        subject: String(s.step),
      });
    }
    // Every step that would run again: the ones that did not finish (started, failed, unsure).
    for (const r of recorded) {
      if (r.kind !== 'tool_call' || r.status === 'succeeded' || r.status === 'skipped') continue;
      const input = r.input as { tool?: string; args?: unknown } | null;
      if (!input?.tool) continue;
      try {
        const g = await this.d.regate({ run, tool: input.tool, args: input.args, seq: r.seq });
        regated.push({ step: r.seq, tool: input.tool, outcome: g.outcome, reason: g.reason });
        if (g.outcome === 'ask')
          add({
            code: 'step_asks',
            severity: 'asks',
            text: `Step ${r.seq} (${input.tool}) would ask you again. An earlier yes does not carry over.`,
            todo: 'You will be asked when it comes up.',
            subject: String(r.seq),
          });
        else if (g.outcome === 'deny')
          add({
            code: 'step_denied',
            severity: 'asks',
            text: `Step ${r.seq} (${input.tool}) is refused now${g.reason ? `: ${g.reason}` : ''}.`,
            todo: 'It will be refused again. Change the setting that refuses it if you want it to run.',
            subject: String(r.seq),
          });
      } catch (e) {
        unchecked(`Step ${r.seq}`, e);
      }
    }

    const blocks = lines.some((l) => l.severity === 'blocks');
    const out: ResumeCheck = {
      run_id: runId,
      thread_id: run.threadId,
      checked_at: this.now().toISOString(),
      status: run.status,
      clear: lines.length === 0,
      lines,
      may_have_run: may.map((s) => ({ step: s.step, tool: s.tool ?? 'a step' })),
      regated,
      can_resume: run.status === 'interrupted' && !blocks,
      needs_folder: needsFolder,
    };

    // The result is part of the record.
    if (ctx && state) {
      try {
        await this.d.log.append(ctx, {
          kind: 'resume.checked',
          payload: {
            mismatches: lines.slice(0, 40).map((l) => ({ code: l.code, text: l.text.slice(0, 200) })),
          },
          cause: 'resume:check',
        });
      } catch {
        /* the check is the answer; a fault in writing it down does not hide it */
      }
    }
    return out;
  }

  private async files(threadId: string, state: TaskState, add: (l: ResumeLine) => void): Promise<void> {
    const applied = state.files.filter((f) => f.status === 'applied' && f.hash_after).slice(-MAX_FILES);
    if (!applied.length) return;
    let roots: string[];
    try {
      roots = (await this.d.roots(threadId)).map((r) => resolve(r));
    } catch (e) {
      add({
        code: 'no_record',
        severity: 'asks',
        text: `The files could not be checked (${(e as Error).message}).`,
        todo: 'Look at them yourself before you carry on.',
        subject: null,
      });
      return;
    }
    if (!roots.length) return;
    for (const f of applied) {
      try {
        let verdict: 'same' | 'changed' | 'gone' = 'gone';
        for (const root of roots) {
          const abs = resolve(root, ...f.path.split('/'));
          if (abs !== root && !abs.startsWith(root + sep)) continue;
          const bytes = await this.d.readFile(abs);
          if (bytes === null) continue;
          verdict = hashContent(bytes) === f.hash_after ? 'same' : 'changed';
          break;
        }
        if (verdict === 'changed')
          add({
            code: 'file_changed',
            severity: 'asks',
            text: `${f.path} is not the file the run left. It was changed after the run.`,
            todo: 'The file on disk wins. Read it again before the run builds on it.',
            subject: f.path,
          });
        else if (verdict === 'gone')
          add({
            code: 'file_gone',
            severity: 'asks',
            text: `${f.path} is gone.`,
            todo: 'The run will not recreate it by itself. Restore it, or tell the run it is gone.',
            subject: f.path,
          });
      } catch {
        /* too large or unreadable: the check says nothing about this file */
      }
    }
  }

  /**
   * SB16: asked before Core re-queues a run by itself after a restart. How many differences the check found
   * (0: put it back). A run with no task record has nothing to compare, so it goes back as it always did. The
   * check is written to the run's record, so the person who finds it interrupted sees what it found.
   */
  async precheck(runId: string): Promise<number> {
    if (!(await this.d.log.get(runId))) return 0;
    const c = await this.check(runId, { asInterrupted: true });
    return c.lines.length;
  }

  /**
   * Resume an interrupted run (GR14: the person's review). Runs the check, and puts the run back in the queue only
   * when nothing blocks and the lines that ask have been read (`acknowledged`). The worker re-gates every step.
   */
  async resume(runId: string, o: { acknowledged: boolean }): Promise<ResumeResult> {
    const check = await this.check(runId);
    if (check.status !== 'interrupted') throw notResumable(check.status);
    const asks = check.lines.some((l) => l.severity === 'asks');
    if (!check.can_resume || (asks && !o.acknowledged)) return { run_id: runId, resumed: false, check };
    const resumed = await this.d.retry(runId);
    return { run_id: runId, resumed, check };
  }
}
