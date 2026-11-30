/**
 * ------------------------------------------------------------------
 *  Title    |  Putting Undo together for Core
 *  Ref      |  spec LB5 (item 3) · main.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One call that builds the undo service and the small
 *           |  hooks each engine calls, so main.ts, the conductor and
 *           |  the engine files add a line each and not a module.
 *  How      |  The built-in agent: the tool registry wraps every tool,
 *           |  so a step that is not read-only gets a baseline before
 *           |  it and a checkpoint after (and its effects noted).
 *           |  Claude Code: `claudeFiles` wraps the file record the
 *           |  live session already calls when the gate lets a tool
 *           |  through (before it runs) and when its result arrives.
 *           |  ACP and native engines: `engine` is given to the live
 *           |  class as `undo`. The lab: `lab` is given to the lab
 *           |  handler. Each hook never throws and never waits for
 *           |  longer than a checkpoint.
 *  Note     |  TODO(phase-5): a command run with a working folder other
 *           |  than the notebook's (a `cd` elsewhere) changes files this
 *           |  store does not watch; its effects are named, its files
 *           |  are not covered. Native engines other than those over
 *           |  ACP have no tool-end hook yet.
 *           |  The shared workspace is checkpointed like a project
 *           |  folder (its `labs` folder is left out, each lab having
 *           |  its own store). A tool that cannot touch a folder (web,
 *           |  memory, notes, a model call) gets no checkpoint, only its
 *           |  effects noted.
 * ------------------------------------------------------------------
 */

import { join } from 'node:path';
import { plugHistory } from '../history/plug';
import { logFor } from '../obs/logger';
import type { RunStore } from '../runs/engine';
import type { LabFileMirror, ToolFileEvent } from '../taskstate/files';
import { hashContent } from '../taskstate/recorder';
import type { ThreadRepo } from '../threads/repo';
import type { ToolRegistry } from '../tools/registry';
import { commandEffects, effectsOf } from './effects';
import { CheckpointHistory } from './historyAdapter';
import { labChanges, labDiff } from './labdiff';
import { undoRoutes } from './routes';
import { type RunInfo, UndoService } from './service';

const log = logFor('undo');

export interface UndoWireDeps {
  dataDir: string;
  tools: ToolRegistry;
  /** The shared workspace (its `labs` folder is left out of its store). */
  workspace: { dir: string };
  /** The disk guard: nearly full stops new checkpoints. */
  hostGuard: { guard: { diskLevel(): 'ok' | 'warn' | 'paused' | 'unknown' } };
  runStore: Pick<RunStore, 'get'>;
  threads: Pick<ThreadRepo, 'getMessage'>;
  /** The task state's record of a lab run's files: an undo tells it what was put back. */
  labFiles?: Pick<LabFileMirror, 'undone'>;
}

/** Tools that cannot change a folder: they get no checkpoint (their effects, a message sent, are still noted). */
const NO_DISK =
  /^(web|knowledge|memory|tool|note|notify|net|http|image|flow|github|compute|sql|terminal\.(read|output)|lab)\./;

/** Claude Code tools that only read: no baseline, no checkpoint. */
const CC_READS = new Set([
  'Read',
  'Grep',
  'Glob',
  'WebFetch',
  'WebSearch',
  'TodoWrite',
  'ExitPlanMode',
  'LS',
]);

/** A file tool's write, as reach/ is told of it (RP2b). */
export interface LinkedWrite {
  runId: string;
  notebookId: string;
  path: string;
  call: string;
  tool: string;
}

const samePath = (a: string, b: string) =>
  a.split('\\').join('/').replace(/\/+$/, '').toLowerCase() ===
  b.split('\\').join('/').replace(/\/+$/, '').toLowerCase();

export function wireUndo(d: UndoWireDeps) {
  const runInfo = async (runId: string): Promise<RunInfo | null> => {
    const run = await d.runStore.get(runId);
    if (!run) return null;
    const cp = (run.checkpoint ?? {}) as Record<string, unknown> & { input?: Record<string, unknown> };
    const text = (v: unknown) => (typeof v === 'string' ? v : null);
    const answer = text(cp.assistantMessageId) ?? text(cp.messageId) ?? run.messageId;
    let user = text(cp.userMessageId) ?? text(cp.input?.userMessageId);
    if (!user && answer) user = (await d.threads.getMessage(answer))?.parent_id ?? null;
    const engine =
      run.kind === 'chat_turn'
        ? 'built-in'
        : run.kind === 'agent'
          ? 'lab'
          : run.kind === 'claude_code'
            ? 'claude-code'
            : run.kind === 'engine'
              ? `acp:${text(cp.engineId) ?? 'engine'}`
              : run.kind;
    const model = text(cp.model) ?? text(cp.answeredBy) ?? undefined;
    return {
      threadId: run.threadId,
      userMessageId: user,
      answerMessageId: answer,
      engine,
      ...(model && { model }),
    };
  };

  const service = new UndoService({
    root: join(d.dataDir, 'undo'),
    runInfo,
    diskLevel: () => d.hostGuard.guard.diskLevel(),
    extraExclude: (folder) => (samePath(folder, d.workspace.dir) ? ['/labs/'] : []),
    // The task state of a lab run records what an undo put back, with the bytes it was put back to (HO2b, HO2c).
    onUndone: async ({ runId, folder, files }) => {
      if (!d.labFiles || !files.length) return;
      if ((await d.runStore.get(runId))?.kind !== 'agent') return;
      const hashes = await service.baseHashes(
        runId,
        folder,
        files.map((f) => f.path),
        (bytes) => hashContent(bytes),
      );
      await d.labFiles.undone(
        runId,
        files.map((f) => ({ path: f.path, before: hashes.get(f.path) ?? null, after: null })),
      );
    },
  });

  // The built-in agent (and every tool the registry holds): a baseline before the first step that could write, a
  // checkpoint after each one.
  type LinkedHook = { before(a: LinkedWrite): Promise<unknown>; after(a: LinkedWrite): Promise<unknown> };
  let linked: LinkedHook | null = null;
  d.tools.setAround(async (spec, args, ctx, run) => {
    if (!ctx.runId || spec.readOnly === true) return run();
    const effects = effectsOf({
      tool: spec.name,
      action: spec.action,
      args,
      mcp: spec.source.kind === 'mcp',
      readOnly: false,
      ...(ctx.callId && { call: ctx.callId }),
    });
    if (NO_DISK.test(spec.action)) {
      if (effects.length) void service.noteEffects(ctx.runId, effects, 'built-in').catch(() => undefined);
      return run();
    }
    const folder = ctx.scope?.project?.dir ?? d.workspace.dir;
    await service.begin({ runId: ctx.runId, folder, engine: 'built-in' });
    // RP2b: a file written in a linked folder (or the thread's scratch) gets that folder's own baseline and checkpoint.
    const at = (args as { path?: unknown } | null)?.path;
    const call = ctx.callId ?? `${spec.name}:${Date.now()}`;
    const into =
      linked && ctx.scope?.notebookId && typeof at === 'string'
        ? { runId: ctx.runId, notebookId: ctx.scope.notebookId, path: at, call, tool: spec.name }
        : null;
    if (into) await linked?.before(into).catch(() => undefined);
    try {
      return await run();
    } finally {
      await service.step({ runId: ctx.runId, folder, call, tool: spec.name, engine: 'built-in', effects });
      if (into) await linked?.after(into).catch(() => undefined);
    }
  });

  const claudeCall = (e: ToolFileEvent) => `${e.callId}`;
  /**
   * Claude Code: wrap the file record the live session calls. `allowed` runs before a tool the gate let through,
   * so the baseline is taken then; `done` runs when its result arrives, so the checkpoint is taken then.
   */
  function claudeFiles<
    T extends {
      allowed(e: ToolFileEvent): Promise<void>;
      denied(e: ToolFileEvent): Promise<void>;
      done(e: ToolFileEvent & { ok: boolean }): Promise<void>;
    },
  >(inner: T): T {
    const own = {
      allowed: async (e: ToolFileEvent) => {
        if (!CC_READS.has(e.tool))
          await service.begin({ runId: e.runId, folder: e.cwd, engine: 'claude-code' });
        return inner.allowed(e);
      },
      done: async (e: ToolFileEvent & { ok: boolean }) => {
        await inner.done(e);
        if (CC_READS.has(e.tool)) return;
        await service.step({
          runId: e.runId,
          folder: e.cwd,
          call: claudeCall(e),
          tool: e.tool,
          engine: 'claude-code',
          effects: effectsOf({
            tool: e.tool,
            args: e.input,
            ...(e.tool.startsWith('mcp__') && { mcp: true }),
            call: e.callId,
          }),
        });
      },
    };
    // A proxy, not a copy: the record's other methods (denied, rewound) and its own state stay the inner object's.
    return new Proxy(inner, {
      get(target, key) {
        if (key === 'allowed' || key === 'done') return own[key];
        const v = Reflect.get(target, key, target);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
  }

  /** ACP and native engines: called from the live class at a tool's end (and at the run's start for the baseline). */
  const engine = {
    begin: (a: { runId: string; folder: string; engineId: string; model?: string | null }) =>
      service.begin({
        runId: a.runId,
        folder: a.folder,
        engine: `acp:${a.engineId}`,
        ...(a.model && { model: a.model }),
      }),
    step: (a: {
      runId: string;
      folder: string;
      engineId: string;
      call: string;
      tool: string;
      args?: unknown;
    }) =>
      service.step({
        runId: a.runId,
        folder: a.folder,
        call: a.call,
        tool: a.tool,
        engine: `acp:${a.engineId}`,
        effects: effectsOf({ tool: a.tool, args: a.args, call: a.call }),
      }),
  };

  /** The lab: a baseline before the engine is prompted, a checkpoint after each tool part that finished. */
  const lab = {
    begin: (runId: string, folder: string) =>
      service.begin({ runId, folder, engine: 'lab', model: 'lab/engine' }),
    step: (runId: string, folder: string, call: string, tool: string, command?: string) =>
      service.step({
        runId,
        folder,
        call,
        tool,
        engine: 'lab',
        effects: command ? commandEffects(command, call) : [],
      }),
    /** The lab mirror's hook: a tool the engine ran has finished. */
    onStep: (e: { runId: string; folder: string; call: string; tool: string; input: unknown }) =>
      service.step({
        runId: e.runId,
        folder: e.folder,
        call: e.call,
        tool: e.tool,
        engine: 'lab',
        effects: effectsOf({ tool: e.tool, args: e.input, call: e.call }),
      }),
    diff: (runId: string, folder: string) => labDiff(service, runId, folder),
    changes: (runId: string, folder: string) => labChanges(service, runId, folder),
  };

  // Undo's checkpoints are one more kind of the one history (HI1): its view lists them per folder.
  plugHistory(new CheckpointHistory(service));
  // Idle upkeep: pack what was added and forget what is older than 30 days (never the newest, never a kept one).
  setInterval(() => void service.maintain().catch(() => undefined), 15 * 60_000).unref();
  log.debug({}, 'undo is wired');
  return {
    service,
    /** RP2b: reach/ says where a file a tool wrote belongs, so a linked folder is checkpointed like the project folder. */
    setLinked(h: LinkedHook | null) {
      linked = h;
    },
    dataDir: d.dataDir,
    workspace: d.workspace,
    tools: d.tools,
    claudeFiles,
    engine,
    lab,
    routes: (runs: Pick<RunStore, 'get'>) => undoRoutes({ service, runs }),
  };
}

export type Undo = ReturnType<typeof wireUndo>;
