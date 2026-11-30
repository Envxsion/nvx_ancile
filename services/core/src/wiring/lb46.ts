/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: Plan and Build, @file, !command, command files
 *  Ref      |  LB46 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold what main.ts calls to give the lab composer its
 *           |  four additions: the Plan and Build switch (the lab
 *           |  bridge reads each thread's mode; a Claude Code thread
 *           |  maps Plan to Claude Code's own plan mode), and the
 *           |  routes for `!command` and for command files.
 *  How      |  wireLb46 takes what the lab and the live sessions
 *           |  already hold and returns `routes`. composer() adds the
 *           |  routes that need the gate, the tool registry and the
 *           |  repositories; main.ts calls it once, before the app is
 *           |  built, so the one `...lb46.routes` sees both.
 *  Note     |  Nothing here writes a grant or a permission value.
 * ------------------------------------------------------------------
 */

import type { Hono } from 'hono';
import type { AppEnv } from '../app';
import { ClaudeCodeFolderTrust } from '../claudecode/folder-trust';
import type { ClaudeCodeLive } from '../claudecode/live';
import { type LabCommandDeps, labCommandRoutes } from '../lab/commands/routes';
import type { LabMirror } from '../lab/event-mirror';
import { labPlace } from '../lab/handler';
import { labModeRoutes } from '../lab/mode-routes';
import { threadMode } from '../lab/plan-mode';
import { labShellRoutes } from '../lab/shell-routes';
import type { Gate } from '../permissions/gate';
import type { RunStore } from '../runs/engine';
import type { RunEventLog } from '../runs/events';
import type { SettingsStore } from '../settings';
import type { ThreadRepo } from '../threads/repo';
import type { ToolRegistry } from '../tools/registry';

export interface Lb46Deps {
  mirror: LabMirror | null;
  threads: ThreadRepo;
  runStore: Pick<RunStore, 'activeForThread'>;
  runEvents: Pick<RunEventLog, 'append'>;
  claudeLive: Pick<ClaudeCodeLive, 'setPlan'>;
  owner: { workspaceId: string; userId: string };
  repos: LabCommandDeps['repos'];
}

export function wireLb46(d: Lb46Deps) {
  const linkedFor = d.repos?.linkedFor?.bind(d.repos);
  // Each ask in a lab run reads its thread's mode, so a switch in the middle of a run applies from the next step.
  d.mirror?.useMode(threadMode(d.threads));
  const routes: Hono<AppEnv>[] = [
    labModeRoutes({
      repo: d.threads,
      runs: d.runStore,
      events: d.runEvents,
      claudePlan: { set: (threadId, plan) => d.claudeLive.setPlan(threadId, plan) },
      workspaceId: d.owner.workspaceId,
      // A thread linked to a repository is a coding thread: the Plan and Build switch shows on it.
      coding: async (t) => !!(await linkedFor?.({ threadId: t.id, notebookId: t.notebook_id })),
    }),
  ];
  return {
    routes,
    /** The routes that need the gate, the tool registry and the repositories; call once, before the app is built. */
    composer(c: {
      gate: Gate;
      tools: ToolRegistry;
      workspace: { dir: string; root: string };
      repos: LabCommandDeps['repos'];
      settings: SettingsStore;
      dataDir: string;
    }) {
      routes.push(
        labShellRoutes({
          gate: c.gate,
          tools: c.tools,
          repo: d.threads,
          userId: d.owner.userId,
          workspaceId: d.owner.workspaceId,
          labDir: (threadId) =>
            labPlace({ workspaceDir: c.workspace.dir, workspaceRoot: c.workspace.root }, threadId).realDir,
          mode: threadMode(d.threads),
        }),
        labCommandRoutes({
          repo: d.threads,
          workspaceId: d.owner.workspaceId,
          dataDir: c.dataDir,
          settings: c.settings,
          folderTrust: new ClaudeCodeFolderTrust({ settings: c.settings }),
          repos: c.repos,
        }),
      );
    },
  };
}
