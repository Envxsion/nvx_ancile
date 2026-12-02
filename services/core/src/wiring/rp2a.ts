/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: a worktree for each parallel run (RP2a)
 *  Ref      |  RP2a · worktrees/
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Connect the worktree service to what is real: which
 *           |  runs are live (the run store), the gate (for the
 *           |  setup command), the undo store (for a folder without
 *           |  git), the engines' working folders, the routes, and
 *           |  the daily pass.
 *  How      |  `worktrees` is one holder. main.ts calls
 *           |  `worktrees.bind(...)` once; before that every finder
 *           |  passes the notebook's project folder through, so the
 *           |  gate and the conductor (created earlier) can already
 *           |  hold `worktrees.gateFinder` and `worktrees.agentFinder`.
 *           |  The built-in agent asks through `agentFinder` (which
 *           |  makes the worktree when its run needs one); the gate
 *           |  asks through `gateFinder` (a lookup only), so it judges
 *           |  a run against the folder the run works in. Claude Code
 *           |  and ACP reach `workFolderHook`.
 *  Note     |  A notebook folder with a limited reach never splits:
 *           |  its excluded parts would not carry into a worktree.
 *           |  TODO(phase-5): carry limited reach into a worktree; the
 *           |  assistant's own git tools (@repo) still act on the
 *           |  project folder, not the run's worktree.
 * ------------------------------------------------------------------
 */

import net from 'node:net';
import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import type { ClaudeCodeLive } from '../claudecode/live';
import { currentContext, newTraceId } from '../context';
import { trackProcess } from '../guard/strays';
import { armPack } from '../handoff/ask';
import type { HandoffService } from '../handoff/service';
import { mapAsk } from '../lab/permission-map';
import { logFor } from '../obs/logger';
import { runnerGrammar } from '../permissions/auto/grammar';
import { refusalForModel } from '../permissions/decide';
import type { FixedCheck } from '../permissions/fixed';
import type { Gate, GateRequest } from '../permissions/gate';
import type { ProjectFolder } from '../permissions/project';
import type { RunAwareFinder } from '../permissions/runFolder';
import type { TaintLedger } from '../permissions/taint';
import type { RepoService } from '../repos/service';
import type { RunRecord } from '../runs/engine';
import type { ThreadRepo } from '../threads/repo';
import type { UndoService } from '../undo/service';
import { WorktreeFolderGuard } from '../worktrees/folderGuard';
import { repoCopyHook, type WorkFolderAsk, workFolderHook } from '../worktrees/hook';
import { namesIn } from '../worktrees/layout';
import { runShell } from '../worktrees/names';
import { worktreeRoutes } from '../worktrees/routes';
import { WorktreeService } from '../worktrees/service';
import type { RunState } from '../worktrees/types';
import { runModelOf } from './rp1a';

const log = logFor('worktrees');

/** The trash module's daily pass takes anything with `enforce()`. */
interface Enforcer {
  enforce(): Promise<unknown>;
}

export interface WorktreeWiring {
  dataDir: string;
  sql: Sql;
  runStore: { get(id: string): Promise<Pick<RunRecord, 'status' | 'threadId'> | undefined> };
  gate: Pick<Gate, 'check' | 'recheck'>;
  undo: Pick<UndoService, 'begin'> & Partial<Pick<UndoService, 'covers' | 'diffAgainstBase'>>; // DI3e reads the last two
  threads: Pick<ThreadRepo, 'getThread' | 'messages'>;
  owner: { userId: string; workspaceId: string };
  /** Stop a run where it is (the run worker's cancel): Pause this run. */
  cancel?: (runId: string) => Promise<unknown>;
  /** RP2c: what runs and threads have read from outside, so a tainted run is proposed nothing. */
  taint?: Pick<TaintLedger, 'state'>;
}

/** The notebook's project folder, as the gate and the conductor read it today. */
type BaseFinder = (notebookId: string) => Promise<ProjectFolder | null>;

const LIVE = new Set(['queued', 'running', 'waiting_approval', 'waiting_compute']);

/** A run's state for the worktree service: live, completed, ended early, or not known. */
export const runStateOf =
  (runs: WorktreeWiring['runStore']) =>
  async (runId: string): Promise<RunState> => {
    const r = await runs.get(runId).catch(() => undefined);
    if (!r) return 'unknown';
    if (LIVE.has(r.status)) return 'live';
    return r.status === 'succeeded' ? 'completed' : 'ended';
  };

const sameFolder = (a: string, b: string) =>
  a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() ===
  b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** Is this port free on this computer (nothing listening on it)? */
export const portFree = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const srv = net.createServer();
    srv.once('error', () => done(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => done(true)));
  });

/** The test, lint and type commands a run ran itself (its terminal steps), for runs whose project names none. */
const CHECKISH = /\b(test|vitest|jest|pytest|lint|tsc|typecheck|check)\b/i;
const testCommandsOf =
  (sql: Sql) =>
  async (runId: string): Promise<string[]> => {
    const rows = await sql<
      { input: unknown }[]
    >`select input from core.run_steps where run_id = ${runId} order by seq`;
    const out = new Set<string>();
    for (const r of rows) {
      const i = r.input as { command?: unknown; args?: { command?: unknown } } | null;
      const c = i?.command ?? i?.args?.command;
      if (typeof c === 'string' && c.length < 500 && CHECKISH.test(c)) out.add(c);
    }
    return [...out].slice(-3);
  };

/**
 * Who a worktree's setup command is asked as. The person's own press on Run setup is a person's answer, a confirm in every tier;
 * a setup the run starts by itself is the run's, and in Auto it is settled without asking (AZ1).
 */
export const setupPrincipal = (confirmed: boolean | undefined): string =>
  confirmed ? 'person:worktree-setup' : 'agent:worktree';

export class Rp2a {
  private svc: WorktreeService | null = null;
  private w: WorktreeWiring | null = null;
  /** Remembered from the first finder asked for (main.ts passes the same one to each). */
  private base: BaseFinder | null = null;

  /** The service, once bound; routes ask for it at each request, so they can be mounted before. */
  get service(): WorktreeService {
    if (!this.svc) throw new Error('worktrees are not wired yet');
    return this.svc;
  }

  /** What the worktrees were bound with (the run store, the undo service, the run worker's cancel): DI3e reads it to show what a run changed. */
  get bound(): WorktreeWiring | null {
    return this.w;
  }

  bind(w: WorktreeWiring): WorktreeService {
    this.w = w;
    const model = runModelOf(w.sql);
    this.svc = new WorktreeService({
      dataDir: w.dataDir,
      runState: runStateOf(w.runStore),
      gate: async (c) => {
        const mapped = mapAsk(
          { permission: 'bash', patterns: [c.command], metadata: { command: c.command } },
          { realDir: c.cwd, virtualDir: c.cwd },
        );
        const req: GateRequest = {
          userId: w.owner.userId,
          principal: setupPrincipal(c.confirmed),
          action: mapped.action,
          resource: mapped.resource,
          toolTier: mapped.tier,
          destructive: mapped.destructive,
          scope: { notebookId: c.notebookId, workspaceId: w.owner.workspaceId },
          runId: c.runId,
          traceId: currentContext()?.traceId ?? newTraceId(),
          tool: mapped.tool,
          args: { command: c.command },
          shell: runnerGrammar(),
        };
        const d = await w.gate.check(req);
        if (d.outcome === 'deny') return { outcome: 'deny', reason: refusalForModel(d) };
        if (d.outcome === 'ask' && c.confirmed) {
          // The person pressed Run setup: decided again on the real text, so a floor still refuses.
          const again = await w.gate.recheck(req);
          return again ? { outcome: 'deny', reason: refusalForModel(again) } : { outcome: 'allow' };
        }
        return { outcome: d.outcome };
      },
      runCommand: (c) =>
        runShell(c, (child) =>
          trackProcess(child, {
            name: 'setup',
            owner: `worktree:${c.cwd}`,
            ownerLabel: 'A setup command for a run',
            folder: c.cwd,
          }),
        ),
      checkpoint: (c) => w.undo.begin({ runId: c.runId, folder: c.folder, engine: c.engine }),
      modelOf: model,
      ...(w.cancel && { pauseRun: w.cancel }),
      ...(w.taint && {
        tainted: async (runId: string) => {
          const threadId = (await w.runStore.get(runId).catch(() => undefined))?.threadId;
          return !!(await w.taint?.state({ runId, threadId }));
        },
      }),
      portFree,
      ranChecks: testCommandsOf(w.sql),
    });
    // Warm what a restart left, then look for overlapping runs while any have a folder of their own.
    void this.svc.folderOfRun('').catch(() => undefined);
    setInterval(() => void this.svc?.watch().catch(() => undefined), 20_000).unref();
    workFolderHook.bind(this.workFolderFor, (cwd) => this.svc?.envForFolder(cwd) ?? {});
    repoCopyHook.bind(async (folder, root) => (await this.svc?.copyOfFolder(folder, root)) ?? null); // RP2c
    return this.svc;
  }

  /**
   * RP2c: Continue in a copy. The handoff pack builder (CC5) and Claude Code's folder change, once both exist. The
   * pack goes with the thread's next Claude Code turn (handoff/ask.ts), never with a message the person did not send.
   */
  bindCopy(d: {
    handoff: Pick<HandoffService, 'write' | 'load'>;
    live: Pick<ClaudeCodeLive, 'setFolder'>;
  }): void {
    if (!this.svc) return;
    this.svc.copy = {
      writePack: async (threadId) => (await d.handoff.write(threadId, 'person')).pack,
      readyPack: async (packId) => void (await d.handoff.load(packId, { target: 'claude_code' })),
      pointThreadAt: async (threadId, cwd) => void (await d.live.setFolder(threadId, { cwd })),
      armPack,
    };
  }

  /** RP2c: the fixed rules for a run with its own copy; asks of the service at each call, so it can be made before `bind`. */
  guard(repos: Pick<RepoService, 'resolve'>): FixedCheck {
    return {
      evaluate: async (call) => (this.svc ? new WorktreeFolderGuard(this.svc, repos).evaluate(call) : null),
    };
  }

  private titleOf = async (threadId: string | null | undefined): Promise<string | undefined> =>
    threadId && this.w
      ? ((await this.w.threads.getThread(threadId).catch(() => undefined))?.title ?? undefined)
      : undefined;

  /**
   * The files the person's last message names (they decide split, stack or serial), and whether the thread was
   * started as parallel (its `parallel_run` setting). Neither leaves this computer.
   */
  private aboutThread = async (
    threadId: string | null | undefined,
  ): Promise<{ names: string[]; parallel: boolean }> => {
    if (!threadId || !this.w) return { names: [], parallel: false };
    const thread = await this.w.threads.getThread(threadId).catch(() => undefined);
    const msgs = await this.w.threads.messages(threadId).catch(() => []);
    const last = [...msgs].reverse().find((m) => m.role === 'user');
    const text = (last?.parts ?? []).map((p) => (p.type === 'text' ? p.text : '')).join('\n');
    return {
      names: namesIn(text),
      parallel: (thread?.settings as { parallel_run?: unknown } | undefined)?.parallel_run === true,
    };
  };

  /** The gate judges a run against the folder it works in: its worktree, else the notebook's project folder. */
  gateFinder(find: BaseFinder): RunAwareFinder {
    this.base = find;
    return async (notebookId, runId) => {
      const base = await find(notebookId);
      const folder = base && runId && this.svc ? await this.svc.folderOfRun(runId) : null;
      return folder ? { dir: folder, roots: [folder] } : base;
    };
  }

  /** The built-in agent's folder: makes the run's worktree when it needs one. */
  agentFinder(find: BaseFinder): RunAwareFinder {
    this.base = find;
    return async (notebookId, runId) => {
      const base = await find(notebookId);
      if (!base || !runId || !this.svc || !this.w) return base;
      const limited = base.roots.length !== 1 || !sameFolder(base.roots[0] ?? '', base.dir);
      const threadId = (await this.w.runStore.get(runId).catch(() => undefined))?.threadId;
      const title = await this.titleOf(threadId);
      const about = await this.aboutThread(threadId);
      const got = await this.svc.acquire({
        ...about,
        runId,
        engine: 'builtin',
        projectDir: base.dir,
        ...(title && { slug: title }),
        inPlaceOnly: limited,
        notebookId,
        ...(threadId && { threadId }),
      });
      if (got.notice) log.info({ run_id: runId, notice: got.notice }, 'a run shares its folder');
      return got.mode === 'in_place' ? base : { dir: got.folder, roots: [got.folder] };
    };
  }

  /** Claude Code and ACP: the folder to use instead of the one they hold, or null to keep it. */
  workFolderFor = async (runId: string, a: WorkFolderAsk): Promise<string | null> => {
    if (!this.svc || !this.w) return null;
    const thread = a.threadId ? await this.w.threads.getThread(a.threadId).catch(() => undefined) : undefined;
    const notebookId = thread?.notebook_id ?? null;
    const project = notebookId && this.base ? await this.base(notebookId).catch(() => null) : null;
    const limited =
      !!project && (project.roots.length !== 1 || !sameFolder(project.roots[0] ?? '', project.dir));
    const got = await this.svc.acquire({
      ...(await this.aboutThread(a.threadId)),
      runId,
      engine: a.engine ?? a.engineId ?? 'engine',
      projectDir: a.cwd,
      ...(thread?.title && { slug: thread.title }),
      inPlaceOnly: a.bound === true || limited,
      bound: a.bound === true,
      notebookId,
      ...(a.threadId && { threadId: a.threadId }),
    });
    if (got.notice) log.info({ run_id: runId, notice: got.notice }, 'a run shares its folder');
    return got.mode === 'in_place' ? null : got.folder;
  };

  /** The daily pass tidies worktrees after it does what it did before. */
  tidy = (inner: Enforcer): Enforcer => ({
    enforce: async () => {
      const result = await inner.enforce();
      await this.svc
        ?.tidy()
        .catch((err: unknown) => log.warn({ err: String(err).slice(0, 200) }, 'worktree tidy failed'));
      return result;
    },
  });

  routes(): Hono<AppEnv> {
    return worktreeRoutes({
      service: {
        list: (f) => this.service.list(f),
        card: (id) => this.service.card(id),
        act: (id, a) => this.service.act(id, a),
        mergePreview: (id, into) => this.service.mergePreview(id, into),
        sharedOffers: (run) => this.service.sharedOffers(run),
        continueInCopy: (run) => this.service.continueInCopy(run),
      },
    });
  }
}

/** The one holder main.ts binds. */
export const worktrees = new Rp2a();
