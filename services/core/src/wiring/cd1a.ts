/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: code intelligence, built outside main.ts
 *  Ref      |  CD1a · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the one factory main.ts calls to give every agent
 *           |  code intelligence: the language-server manager and its
 *           |  installer, the seven `code_*` tools (registered last),
 *           |  the errors-after-an-edit hook, the Settings routes and
 *           |  the read tools on Ancile's MCP server. Also the
 *           |  workspace and tool registry block, moved out of
 *           |  main.ts unchanged to make room for the call.
 *  How      |  `wireCodeIntel` takes what main.ts already holds and
 *           |  returns `routes`, `mcp` (for mcpEndpoint) and `stop`.
 *           |  A notebook's project folder comes from the tool's own
 *           |  scope when the conductor gave it, or is looked up by
 *           |  notebook for a call that comes in by MCP. The rename
 *           |  asks `permissions/decide` read only (like an
 *           |  automation's Test run) about `fs.write` on each real
 *           |  file: a deny or a critical ask (a protected file)
 *           |  stops it; an ordinary ask is covered by the person's
 *           |  yes to the rename, whose approval listed the files.
 *  Note     |  `stop` ends every language server Core started.
 * ------------------------------------------------------------------
 */

import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Hono } from 'hono';
import type { AppEnv } from '../app';
import { AfterEdit } from '../codeintel/after-edit';
import { SERVERS } from '../codeintel/catalogue';
import { LspInstaller } from '../codeintel/install';
import { labErrors } from '../codeintel/lab-errors';
import { LspManager } from '../codeintel/manager';
import type { McpCodeDeps } from '../codeintel/mcp';
import { codeRoutes } from '../codeintel/routes';
import { CodeServers } from '../codeintel/servers';
import { CodeIntel } from '../codeintel/service';
import { StructureCode } from '../codeintel/structure';
import { structureTools } from '../codeintel/structure-tools';
import { codeTools } from '../codeintel/tools';
import type { AncileConfig } from '../config/load';
import type { Env } from '../env';
import { canonicalPath, canonicalProject } from '../files/canonical';
import type { IdleSession } from '../guard/hooks';
import type { ProjectFolders } from '../notebooks/folder';
import { type DecideDeps, decide } from '../permissions/decide';
import { configureOwnWorkspace } from '../permissions/selfguard';
import { fsTools, virtualOf, Workspace } from '../tools/builtin/fs';
import { overrideFor, ToolRegistry, type ToolScope } from '../tools/registry';
import { projectFolderFor } from './qf15';

/** The shared workspace folder and the tool registry, with the file tools in it (moved out of main.ts unchanged). */
export async function buildToolbox(env: Env, config: AncileConfig) {
  const wanted = resolve(env.ANCILE_WORKSPACE_DIR ?? resolve(env.ANCILE_DATA_DIR, 'workspace'));
  // Made first so its real spelling can be read. The lab's folder, the editor roots and every path the engines print
  // come back as the real one (a Windows short name or a link is resolved), so the workspace is held that way too.
  await mkdir(wanted, { recursive: true });
  const workspace = new Workspace(await canonicalPath(wanted), config.tools?.workspace_root ?? '/workspace');
  await workspace.ensure();
  // The data-folder floor (permissions/ownData.ts) needs to know which of the data folder's places are the workspace's.
  configureOwnWorkspace({ dir: workspace.dir, root: workspace.root });
  const tools = new ToolRegistry();
  for (const t of fsTools(workspace)) tools.register(t, overrideFor(config.tools?.tools, t.action));
  return { workspace, tools };
}

export interface CodeIntelWiring {
  /** Mounted with the other routes. */
  routes: Hono<AppEnv>;
  /** Passed to mcpEndpoint as `code`. */
  mcp: McpCodeDeps;
  service: CodeIntel;
  /** CD1b: search and rewrite by code structure. */
  structure: StructureCode;
  manager: LspManager;
  installer: LspInstaller;
  labErrors(dir: string, files: string[]): ReturnType<typeof labErrors>;
  stop(): Promise<void>;
}

export async function wireCodeIntel(d: {
  tools: ToolRegistry;
  config: AncileConfig;
  workspace: Workspace;
  dataDir: string;
  owner: { workspaceId: string };
  folders: () => ProjectFolders;
  decide: Pick<DecideDeps, 'policy' | 'grants'>;
  /** The host guard (guard/), which may close idle servers when memory is short. */
  guard?: { registerSessions(source: () => IdleSession[]): void };
  /** Tests give one that looks in their own folder for a program; Core makes its own. */
  installer?: LspInstaller;
}): Promise<CodeIntelWiring> {
  const installer = d.installer ?? new LspInstaller({ dir: join(d.dataDir, 'codeintel') });
  await installer.load();
  const manager = new LspManager({
    programs: (id) => installer.program(id),
    enabled: (id) => installer.enabled(id),
    installing: (id) => installer.installing(id),
  });
  manager.start();
  // C2: when the computer is short of memory the guard may close the longest idle server first.
  d.guard?.registerSessions(() => manager.idleSessions());
  // Core ends with process.exit: the language servers it started go with it.
  process.once('exit', () => manager.killAll());

  const findProject = projectFolderFor(d.folders);
  // The project folder in its real spelling (files/canonical.ts): the gate, the language servers and ast-grep all
  // say where a file is as the disk spells it, and a folder given as a Windows short name, a link or macOS's /var
  // would never compare equal to that.
  const projectOf = async (scope: ToolScope | undefined) => {
    const own = scope?.project ?? (scope?.notebookId ? await findProject(scope.notebookId) : null);
    return own ? canonicalProject(own) : null;
  };

  // The rename asks the gate, read only, about each real file as `fs.write` (no grant is used, nobody is asked).
  const decideDeps: DecideDeps = { ...d.decide, workspaceRoot: d.workspace.root, fs: d.workspace.probe() };
  const gateWrite = async (file: string, scope?: ToolScope) => {
    const project = await projectOf(scope);
    const out = await decide(
      {
        principal: 'agent:default',
        action: 'fs.write',
        resource: `fs:${virtualOf(d.workspace, file, project ? { ...scope, project } : scope)}`,
        toolTier: 'gated',
        destructive: false,
        scope: {
          workspaceId: d.owner.workspaceId,
          ...(scope?.notebookId && { notebookId: scope.notebookId }),
          ...(scope?.threadId && { threadId: scope.threadId }),
        },
        ...(project && { project }),
      },
      decideDeps,
    );
    if (out.outcome === 'deny') return { ok: false as const, reason: out.reason };
    if (out.outcome === 'ask' && out.tier === 'critical')
      return { ok: false as const, reason: 'that file is protected, so it needs its own approval' };
    return { ok: true as const };
  };

  const service = new CodeIntel({
    manager,
    project: projectOf,
    enabled: (id) => installer.enabled(id),
    gateWrite,
  });
  // For a call that comes in by MCP (the lab, Claude Code), which holds a notebook but not its project folder.
  const scoped = async (scope: ToolScope): Promise<ToolScope> => {
    if (scope.project) return scope;
    const project = await projectOf(scope);
    return project ? { ...scope, project } : scope;
  };
  // Registered last: the end of the tool list.
  const anyServerOn = () => SERVERS.some((s) => installer.enabled(s.id));
  for (const t of codeTools({ service, ws: d.workspace, scoped, anyServerOn }))
    d.tools.register(t, overrideFor(d.config.tools?.tools, t.action));
  // CD1b: search and rewrite by code structure (ast-grep), offered once ast-grep is turned on. It is run from a folder
  // of ours, never from the project, and a rewrite asks `gateWrite` about each real file as the rename does.
  const structure = new StructureCode({
    program: () => installer.program('ast-grep'),
    project: projectOf,
    workDir: join(d.dataDir, 'codeintel', 'astgrep'),
    gateWrite,
  });
  const astGrepOn = () => installer.enabled('ast-grep');
  for (const t of structureTools({ structure, ws: d.workspace, scoped, astGrepOn }))
    d.tools.register(t, overrideFor(d.config.tools?.tools, t.action));
  // LB7: the errors a file has after the built-in agent writes it come back with the write.
  d.tools.addAfter(new AfterEdit({ service }).hook());

  return {
    routes: codeRoutes({ servers: new CodeServers(installer, manager) }),
    mcp: { registry: d.tools, project: (id) => findProject(id), workspaceId: d.owner.workspaceId },
    service,
    structure,
    manager,
    installer,
    // LB7: after a lab run, the errors in the files it changed (lab/handler.ts `codeErrors`).
    labErrors: (dir, files) => labErrors(service, dir, files),
    stop: () => manager.stopAll(),
  };
}
