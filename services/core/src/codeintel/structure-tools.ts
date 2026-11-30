/**
 * ------------------------------------------------------------------
 *  Title    |  The structure tools
 *  Ref      |  CD1b · DESIGN.md §5.2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two tools for finding and changing code by its shape:
 *           |  code_search_structure (a read: no asking) and
 *           |  code_rewrite (a write: asks like a file write, and the
 *           |  approval shows every file with its changes). Both are
 *           |  ast-grep, and both are offered to a model only once
 *           |  ast-grep is turned on.
 *  How      |  A tool is a ToolSpec like the code tools in tools.ts:
 *           |  the conductor, the lab's MCP server and Claude Code's
 *           |  all run permissions/decide on `action` and `resource`
 *           |  before execute. The resource is the real file or
 *           |  folder the call looks at, the way the file tools name
 *           |  it, so a grant or a deny written for files applies.
 *           |  `scoped` fills in the notebook's project folder for a
 *           |  call that comes in by MCP.
 *  Note     |  Registered after the code tools, at the end of the list
 *           |  (wiring/cd1a.ts). A connected app gets the search only
 *           |  (codeintel/mcp.ts).
 * ------------------------------------------------------------------
 */

import { CODE_BRIEFING_MAX_ITEMS } from '@nvx/contracts';
import { virtualOf, type Workspace } from '../tools/builtin/fs';
import type { ToolScope, ToolSpec } from '../tools/registry';
import type { StructureCode } from './structure';

export interface StructureToolsDeps {
  structure: StructureCode;
  ws: Workspace;
  /** Fill in a scope's project folder (for a call from MCP, which has a notebook but no project). */
  scoped?: (scope: ToolScope) => Promise<ToolScope>;
  /** Is ast-grep turned on? A model is offered the tools only then (their schemas cost every turn). */
  astGrepOn?: () => boolean;
}

type Args = Record<string, unknown>;
const asArgs = (a: unknown): Args => (a && typeof a === 'object' ? (a as Args) : {});
const optStr = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

const pattern = {
  type: 'string',
  maxLength: 2000,
  description:
    'Code in the language, as a pattern. $NAME stands for one piece of code (an expression, a name) and $$$NAME for several (arguments, statements). Example: console.log($ARG).',
};
const language = {
  type: 'string',
  description:
    'ts, tsx, js, jsx, py, rs, go, java, c, cpp, csharp, kotlin, swift, ruby, php, html, css, json, yaml, bash, lua or scala. Only files of that language are looked at: ts does not include .tsx files (use tsx), and js includes .jsx.',
};
const path = {
  type: 'string',
  description:
    'A file or folder to look in, relative to the project folder or absolute inside it. Leave out for the whole project.',
};

/** The structure tools, in the order they are registered. */
export function structureTools(d: StructureToolsDeps): ToolSpec[] {
  const { structure, ws } = d;
  const common = {
    source: { kind: 'builtin' } as const,
    offerToEngines: true,
    resource: (a: unknown, scope?: ToolScope) => `fs:${virtualOf(ws, asArgs(a).path ?? '.', scope)}`,
    ...(d.scoped && { scoped: d.scoped }),
    ...(d.astGrepOn && { offerWhen: d.astGrepOn }),
  };
  const question = (a: Args) => ({
    pattern: String(a.pattern ?? ''),
    language: String(a.language ?? ''),
    path: optStr(a.path),
  });

  return [
    {
      ...common,
      name: 'code_search_structure',
      action: 'code.search_structure',
      tier: 'auto',
      destructive: false,
      readOnly: true,
      description:
        'Find code by its shape, not its words: give a pattern written as code with $NAME for one piece of code and $$$NAME for several, and the language. Each match comes with its file:line, the matched code, a few numbered lines around it, what every $NAME stood for and a handle for code_open. Example: pattern "console.log($ARG)" in ts finds every console.log call whatever its argument. Needs ast-grep turned on in Settings.',
      inputSchema: {
        type: 'object',
        properties: {
          pattern,
          language,
          path,
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: CODE_BRIEFING_MAX_ITEMS,
            description: 'Most matches to list. The answer is also capped in size.',
          },
        },
        required: ['pattern', 'language'],
        additionalProperties: false,
      },
      execute: (a, ctx) => {
        const x = asArgs(a);
        const n = Number(x.limit);
        return structure.search(
          { ...question(x), ...(Number.isFinite(n) && n >= 1 && { limit: n }) },
          ctx.scope,
          ctx.signal,
        );
      },
    },
    {
      ...common,
      name: 'code_rewrite',
      action: 'code.rewrite',
      tier: 'gated',
      destructive: false,
      description:
        'Change code by its shape: every place that matches the pattern becomes the replacement, in every file under the folder. $NAME in the pattern is a piece of code the replacement can use again, and $$$NAME several. NVX Ancile shows each file with its changes and asks first, and nothing is written if any file changed in the meantime. Example: pattern "console.log($ARG)", replacement "logger.info($ARG)", language ts. Needs ast-grep turned on in Settings.',
      inputSchema: {
        type: 'object',
        properties: {
          pattern,
          replacement: {
            type: 'string',
            maxLength: 4000,
            description: 'What each match becomes, using the same $NAME and $$$NAME. Not empty.',
          },
          language,
          path,
        },
        required: ['pattern', 'replacement', 'language'],
        additionalProperties: false,
      },
      // What the approval shows: every file, and its changes. Read only.
      preview: (a, scope) => structure.previewRewrite(rewriteOf(asArgs(a)), scope),
      execute: (a, ctx) => structure.rewrite(rewriteOf(asArgs(a)), ctx.scope, ctx.signal),
    },
  ];

  function rewriteOf(x: Args) {
    return { ...question(x), replacement: typeof x.replacement === 'string' ? x.replacement : '' };
  }
}
