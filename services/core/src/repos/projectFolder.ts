/**
 * ------------------------------------------------------------------
 *  Title    |  The one tool that reaches the main project folder
 *  Ref      |  RP2c item 1, product decision 1 · repos/tools.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A run that works in its own copy of a project acts on
 *           |  the copy with every repository tool. When it really
 *           |  means the main folder (to merge its branch there, say),
 *           |  this one tool runs one local git tool there. It replaces
 *           |  a `folder: "project"` option that sat on all 22 tools
 *           |  and cost about 650 tokens in every request.
 *  How      |  `git_in_project_folder { tool, arguments }`, where `tool`
 *           |  is one of the local git tools (never push, never a
 *           |  GitHub tool: those keep their own names and their own
 *           |  checks). The gate asks first, through the fixed check in
 *           |  worktrees/folderGuard.ts, naming both folders and the
 *           |  tool; the ask is never remembered. A run that works in
 *           |  the project folder itself has nothing to choose: the tool
 *           |  refuses and names the tool to call directly, so nothing
 *           |  reaches a tool by a way that skips its own tier.
 *  Note     |  Its own tier is auto: the asking is the fixed check's,
 *           |  which asks only for a run that has a copy to protect (a
 *           |  run alone is not asked, and the tool refuses it). Its
 *           |  action is `git.project_folder`, so the Read only preset
 *           |  (which names its git actions) does not offer it.
 * ------------------------------------------------------------------
 */

import type { ToolScope, ToolSpec } from '../tools/registry';

/** What the tool needs of each local git tool it can run. */
export interface LocalOp {
  name: string;
  run: (
    repoId: string,
    args: Record<string, unknown>,
    ctx: { signal: AbortSignal; runId?: string },
  ) => Promise<unknown>;
}

export interface ProjectFolderDeps {
  ops: readonly LocalOp[];
  /** The repository's name for a resource, as the other tools use it. */
  resourceName: (repo: unknown, scope?: ToolScope) => string;
  resolveId: (args: unknown, scope?: ToolScope) => Promise<string>;
  /** Does the call come from a run that has its own copy of this repository? */
  hasCopy: (args: unknown, scope?: ToolScope) => Promise<boolean>;
}

const argsOf = (args: unknown): Record<string, unknown> =>
  args && typeof args === 'object' ? (args as Record<string, unknown>) : {};

export function projectFolderTool(d: ProjectFolderDeps): ToolSpec {
  const names = d.ops.map((o) => o.name);
  return {
    name: 'git_in_project_folder',
    description:
      "Run one local git tool on the main project folder instead of this run's own copy of it (to merge your branch there, say). Only for a run that has its own copy. Asks first. Pushing and GitHub tools are not available here.",
    inputSchema: {
      type: 'object',
      properties: {
        tool: { type: 'string', enum: names, description: 'The git tool to run, such as git_status.' },
        arguments: { type: 'object', description: "That tool's own arguments." },
        repo: { type: 'string', description: 'Repository name, if it is not the one linked here.' },
      },
      required: ['tool'],
      additionalProperties: false,
    },
    action: 'git.project_folder',
    tier: 'auto',
    destructive: false,
    source: { kind: 'builtin' },
    resource: (args, scope) => `repo:${d.resourceName(argsOf(args).repo, scope)}/project-folder`,
    execute: async (args, ctx) => {
      const a = argsOf(args);
      const op = d.ops.find((o) => o.name === a.tool);
      if (!op) throw new Error(`Name one of: ${names.join(', ')}.`);
      if (!(await d.hasCopy(args, ctx.scope)))
        throw new Error(
          `This run works in the project folder itself, so there is nothing to choose. Call ${op.name} directly.`,
        );
      // No `within`: the repository service answers for the main folder, which is the point.
      return op.run(await d.resolveId(args, ctx.scope), argsOf(a.arguments), {
        signal: ctx.signal,
        ...(ctx.runId && { runId: ctx.runId }),
      });
    },
    preview: async (args, scope) => ({
      repository: d.resourceName(argsOf(args).repo, scope),
      tool: argsOf(args).tool,
      arguments: argsOf(args).arguments ?? {},
      where: "the main project folder, not this run's own copy",
    }),
  };
}
