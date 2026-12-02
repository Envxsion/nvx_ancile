/**
 * ------------------------------------------------------------------
 *  Title    |  Lab runs
 *  Ref      |  DESIGN.md §1.4, ROADMAP.md Phase 2 (lab lane)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  "Run in lab" on a message: the engine works on it in the
 *           |  thread's lab folder (<workspace>/labs/<thread>), its
 *           |  steps stream into the thread, every tool it uses asks
 *           |  Core first, and Undo puts the files back.
 *  How      |  An `agent` run. One engine session per thread, so a
 *           |  second "Run in lab" continues with what the first did.
 *           |  The prompt is sent once (a recorded step), then the run
 *           |  waits for the mirror to see the session go idle. A
 *           |  restart re-attaches to the same session and asks the
 *           |  engine whether it already finished. Stop ends the wait at
 *           |  once (even with the engine down); a deadline (default 30
 *           |  minutes) ends it with lab.timed_out.
 * ------------------------------------------------------------------
 */

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { AncileError, type Usage } from '@nvx/contracts';
import { withLabErrors } from '../codeintel/lab-errors';
import { logFor } from '../obs/logger';
import {
  type RunContext,
  type RunHandler,
  type RunOutcome,
  RunOwnershipLost,
  type RunRecord,
  StepUncertain,
} from '../runs/engine';
import type { LabFileChange, LabFileMirror } from '../taskstate/files';
import type { ThreadRepo } from '../threads/repo';
import type { Engine } from './engine-client';
import type { LabMirror, LabOutcome } from './event-mirror';
import { type FormatOutcome, formatEdited } from './format';
import {
  foldersMentioned,
  loadProjectInstructions,
  type ProjectInstructions,
  withInstructions,
} from './instructions';
import type { LabPrivacy } from './private-calls';

export interface LabCheckpoint {
  v: 1;
  threadId: string;
  workspaceId: string;
  messageId: string;
  prompt: string;
  sessionId: string | null;
  promptMessageId: string | null;
}

export interface LabDeps {
  engine: Engine;
  mirror: LabMirror;
  repo: ThreadRepo;
  /** Real folder of the workspace; labs live in its labs/ folder. */
  workspaceDir: string;
  workspaceRoot: string;
  /** LB5: the shadow store: a baseline before the run, and what the run changed against it (undo/wire.ts). */
  undo: {
    begin(runId: string, folder: string): Promise<void>;
    step(runId: string, folder: string, call: string, tool: string): Promise<unknown>;
    changes(runId: string, folder: string): Promise<LabFileChange[]>;
  };
  /** How long one lab run may take before it is stopped (default 30 minutes). */
  deadlineMs?: number;
  /**
   * LB2/LB3: the repository this thread works for, when it is one the owner
   * registered. Without it the lab reads no AGENTS.md or CLAUDE.md.
   */
  projectRoot?: (threadId: string) => Promise<{ root: string; name: string } | null>;
  /** HO2b: records the files a run changed in its task state (taskstate/files.ts LabFileMirror). */
  files?: Pick<LabFileMirror, 'record'>;
  /** LB3: is format on edit switched on? */
  formatOnEdit?: () => Promise<boolean>;
  /**
   * CD1a (LB7): the errors the files a finished run changed now have, in words for the lab's next turn; null when
   * there is nothing to say. Never blocks a run (codeintel/lab-errors.ts).
   */
  codeErrors?: (
    dir: string,
    files: string[],
  ) => Promise<{ text: string; errors: number; files: number } | null>;
  /**
   * PV6: a run that waited, or came back after a restart, is checked again when it starts: a notebook may
   * have turned private since the message was sent.
   */
  privacy?: Pick<LabPrivacy, 'assertCanStart'>;
  /** LB3: may this formatter command run? The permission gate decides (shell.exec). */
  allowFormat?: (
    line: string,
    who: { threadId: string; runId: string; traceId: string; workspaceId: string },
  ) => Promise<boolean>;
}

const log = logFor('lab');
export const LAB_DEADLINE_MS = 30 * 60_000;

export const LAB_MODEL_NAME = 'The lab';

export function labPlace(deps: Pick<LabDeps, 'workspaceDir' | 'workspaceRoot'>, threadId: string) {
  return {
    realDir: join(deps.workspaceDir, 'labs', threadId),
    virtualDir: `${deps.workspaceRoot}/labs/${threadId}`,
  };
}

export function labHandler(deps: LabDeps): RunHandler {
  return {
    async execute(ctx: RunContext): Promise<RunOutcome> {
      const run = ctx.run;
      const cp = structuredClone(run.checkpoint) as LabCheckpoint;
      const place = labPlace(deps, cp.threadId);
      const emit = (e: Parameters<RunContext['events']['append']>[1]) => ctx.events.append(run.id, e);
      try {
        await deps.privacy?.assertCanStart(cp.threadId);
      } catch (err) {
        // Nothing has been sent to the engine. Say why on the message; no model was asked.
        if (!(err instanceof AncileError)) throw err;
        const error = { code: err.code, title: err.title, hint: err.hint };
        await deps.repo.updateMessage(cp.messageId, {
          status: 'error',
          provenance: { model_name: LAB_MODEL_NAME, error },
        });
        await emit({ type: 'error', ...error, attempts: [] });
        return { kind: 'failed', error };
      }
      await mkdir(place.realDir, { recursive: true });
      await deps.repo.updateMessage(cp.messageId, { status: 'streaming', run_id: run.id });
      // LB7: the errors the last run left in what it changed are said first in this prompt, once.
      if (run.attempt === 0 && deps.codeErrors) {
        const left = (
          (await deps.repo.getThread(cp.threadId))?.settings as Record<string, unknown> | undefined
        )?.lab_errors;
        if (typeof left === 'string' && left) {
          cp.prompt = withLabErrors(cp.prompt, left);
          await deps.repo.patchThread(cp.threadId, { settings: { lab_errors: '' } as never });
          await ctx.checkpoint(cp);
        }
      }

      if (!cp.sessionId) {
        const thread = await deps.repo.getThread(cp.threadId);
        const known = (thread?.settings as { lab_session?: string } | undefined)?.lab_session;
        cp.sessionId = known ?? (await deps.engine.createSession(place.realDir, thread?.title ?? 'Lab')).id;
        if (!known)
          await deps.repo.patchThread(cp.threadId, { settings: { lab_session: cp.sessionId } as never });
        await ctx.checkpoint(cp);
      }
      const sessionId = cp.sessionId;
      // LB2: the owner's AGENTS.md / CLAUDE.md go with the prompt, only for a repository they registered.
      const project = await deps.projectRoot?.(cp.threadId).catch(() => null);
      const instructions: ProjectInstructions = project
        ? await loadProjectInstructions(project.root, await foldersMentioned(cp.prompt, project.root)).catch(
            () => ({ files: [], omitted: [], text: '' }),
          )
        : { files: [], omitted: [], text: '' };
      if (instructions.files.length)
        log.info(
          { run_id: run.id, files: instructions.files.map((f) => f.path) },
          'lab: project instructions loaded',
        );
      await deps.mirror.attach({
        runId: run.id,
        traceId: run.traceId,
        threadId: cp.threadId,
        workspaceId: cp.workspaceId,
        messageId: cp.messageId,
        sessionId,
        place,
      });
      await emit({
        type: 'model',
        message_id: cp.messageId,
        model_id: 'lab/engine',
        display_name: LAB_MODEL_NAME,
      });

      const onAbort = () => void deps.engine.abort(sessionId).catch(() => undefined);
      ctx.signal.addEventListener('abort', onAbort);
      try {
        if (run.attempt > 0)
          await emit({
            type: 'message.snapshot',
            message_id: cp.messageId,
            parts: deps.mirror.snapshot(sessionId),
          });
        // LB5: the baseline checkpoint. Taking it again is harmless as long as the prompt was not sent.
        await ctx.once(
          0,
          'lab_snapshot',
          {},
          async () => {
            await deps.undo.begin(run.id, place.realDir);
            return true;
          },
          { rerunnable: true },
        );
        try {
          await ctx.once(1, 'lab_prompt', { sessionId }, async () => {
            deps.mirror.markStarted(sessionId);
            await deps.engine.prompt(sessionId, place.realDir, withInstructions(cp.prompt, instructions));
            return true;
          });
        } catch (err) {
          // A restart hit while the prompt was being sent: it may or may not
          // have reached the engine, and sending it twice would do the work twice.
          if (!(err instanceof StepUncertain)) throw err;
          const error = { code: err.code, title: err.title, hint: err.hint };
          await deps.repo.updateMessage(cp.messageId, {
            status: 'error',
            provenance: { model_name: LAB_MODEL_NAME, error },
          });
          await emit({ type: 'error', ...error, attempts: [] });
          return { kind: 'failed', error };
        }
        deps.mirror.markStarted(sessionId);
        // After a restart the session may have finished while nobody was listening.
        if (run.attempt > 0) await deps.mirror.check(sessionId);
        let outcome: LabOutcome;
        try {
          outcome = await deps.mirror.wait(sessionId, {
            signal: ctx.signal,
            deadlineMs: deps.deadlineMs ?? LAB_DEADLINE_MS,
          });
        } catch (err) {
          if (!(err instanceof AncileError) || err.code !== 'lab.timed_out') throw err;
          log.warn({ run_id: run.id, session: sessionId }, 'lab run hit its deadline; stopping it');
          await deps.engine.abort(sessionId).catch(() => undefined);
          outcome = {
            status: 'error',
            parts: deps.mirror.snapshot(sessionId),
            usage: { input: 0, output: 0, costUsd: 0 },
            error: { code: err.code, title: err.title, hint: err.hint },
            promptMessageId: null,
          };
        }
        // Another worker owns this run now: leave the message to it.
        if (ctx.signal.reason instanceof RunOwnershipLost) throw ctx.signal.reason;
        // LB3: format what the run edited, before the diff is read. It never blocks the edit.
        let format: FormatOutcome | null = null;
        if (
          outcome.status === 'complete' &&
          !ctx.signal.aborted &&
          (await deps.formatOnEdit?.().catch(() => false))
        ) {
          try {
            const changed = (await deps.undo.changes(run.id, place.realDir))
              .filter((c) => c.after !== null)
              .map((c) => c.path);
            if (changed.length)
              format = await formatEdited(place.realDir, changed, {
                ...(project && { repoRoot: project.root }),
                allow: (line) =>
                  deps.allowFormat?.(line, {
                    threadId: cp.threadId,
                    runId: run.id,
                    traceId: run.traceId,
                    workspaceId: cp.workspaceId,
                  }) ?? Promise.resolve(false),
              });
          } catch (err) {
            log.warn({ err, run_id: run.id }, 'lab: format on edit failed; the edit is unchanged');
          }
          if (format && format.status !== 'none')
            log.info({ run_id: run.id, status: format.status }, 'lab: format on edit');
        }
        // LB7: the files the run changed may have errors now. The answer says so, and the lab is told at its next turn.
        let left: { text: string; errors: number; files: number } | null = null;
        if (outcome.status === 'complete' && !ctx.signal.aborted && deps.codeErrors) {
          try {
            const changed = (await deps.undo.changes(run.id, place.realDir))
              .filter((c) => c.after !== null)
              .map((c) => c.path);
            left = changed.length ? await deps.codeErrors(place.realDir, changed) : null;
            if (left)
              await deps.repo.patchThread(cp.threadId, { settings: { lab_errors: left.text } as never });
          } catch (err) {
            log.warn(
              { err, run_id: run.id },
              'lab: errors after the run could not be read; the run is unchanged',
            );
          }
        }
        // HO2b: the task state records which files the run really changed, with hashes. A fault never blocks the run.
        // LB5: one last checkpoint, for what a tool ran back to back or the formatter changed after the last step.
        await deps.undo.step(run.id, place.realDir, 'lab_end', 'lab').catch(() => undefined);
        if (deps.files) {
          await deps.files
            .record(run.id, await deps.undo.changes(run.id, place.realDir))
            .catch((err: unknown) =>
              log.warn({ err, run_id: run.id }, 'lab: could not record the files changed'),
            );
        }
        cp.promptMessageId = outcome.promptMessageId;
        await ctx.checkpoint(cp);
        const status = ctx.signal.aborted ? 'stopped' : outcome.status;
        const usage: Usage = {
          input_tokens: outcome.usage.input,
          output_tokens: outcome.usage.output,
          cached_tokens: 0,
          cost_usd: outcome.usage.costUsd,
        };
        await deps.repo.updateMessage(cp.messageId, {
          parts: outcome.parts,
          status,
          model_id: null,
          usage,
          provenance: {
            model_name: LAB_MODEL_NAME,
            lab: {
              session_id: sessionId,
              prompt_message_id: outcome.promptMessageId,
              folder: place.virtualDir,
              ...(instructions.files.length && {
                instructions: instructions.files.map((f) => ({
                  file: f.path,
                  bytes: f.bytes,
                  truncated: f.truncated,
                })),
              }),
              ...(left && { errors: { errors: left.errors, files: left.files } }),
              ...(format &&
                format.status !== 'none' && {
                  format: {
                    status: format.status,
                    formatter: format.name,
                    note: format.note,
                    ...(format.status === 'formatted' && { files: format.files }),
                  },
                }),
            },
            ...(outcome.error && { error: { code: 'lab.failed', ...outcome.error } }),
          },
        });
        await deps.repo.patchThread(cp.threadId, {});
        await emit({ type: 'usage', message_id: cp.messageId, usage });
        if (status === 'stopped') return { kind: 'cancelled' };
        if (outcome.error) {
          const error = {
            code: outcome.error.code ?? 'lab.failed',
            title: outcome.error.title,
            hint: outcome.error.hint,
          };
          await emit({ type: 'error', ...error, attempts: [] });
          return { kind: 'failed', error };
        }
        return { kind: 'done' };
      } finally {
        ctx.signal.removeEventListener('abort', onAbort);
        await deps.mirror
          .detach(sessionId)
          .catch((err) =>
            log.warn({ err, run_id: run.id }, 'could not withdraw the open questions of a lab run'),
          );
      }
    },

    async cancelled(run: RunRecord) {
      const cp = run.checkpoint as LabCheckpoint;
      if (cp.sessionId) await deps.engine.abort(cp.sessionId).catch(() => undefined);
      await deps.repo.updateMessage(cp.messageId, { status: 'stopped' });
    },

    async failed(run: RunRecord, error) {
      const cp = run.checkpoint as LabCheckpoint;
      if (cp.sessionId) await deps.engine.abort(cp.sessionId).catch(() => undefined);
      await deps.repo.updateMessage(cp.messageId, {
        status: 'error',
        provenance: { model_name: LAB_MODEL_NAME, error },
      });
    },
  };
}
