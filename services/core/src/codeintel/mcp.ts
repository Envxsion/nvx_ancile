/**
 * ------------------------------------------------------------------
 *  Title    |  Code intelligence on Ancile's MCP server
 *  Ref      |  CD1a · mcp/server.ts · DESIGN §4.4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let an app you connected (an editor, a desktop
 *           |  assistant) ask NVX Ancile for definitions, references,
 *           |  symbols, types, errors and more of a function, inside
 *           |  a notebook's project folder, as briefings, and (CD1b) to
 *           |  find code by its shape with ast-grep.
 *  How      |  Seven read tools, `ancile.code_definition` and the rest,
 *           |  each taking the notebook's id. The call runs the same
 *           |  tool the agents use (tools.ts) after the permission
 *           |  gate has been asked on the tool's own action and its
 *           |  real file, so what the app was granted when it
 *           |  connected is what it can do.
 *  Note     |  There is no rename or rewrite here. Those write files,
 *           |  and a grant given when an app connects covers every
 *           |  file; they stay with the agents, where each call asks.
 * ------------------------------------------------------------------
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ToolRegistry, ToolScope } from '../tools/registry';
import { renderBriefing } from './briefing';
import type { Project } from './target';

/** The tools an app can be given, and the permission action each one needs (merged into SERVED_TOOLS). */
export const CODE_SERVED_TOOLS = {
  'ancile.code_definition': { action: 'code.definition', title: 'Find where a symbol is defined' },
  'ancile.code_references': { action: 'code.references', title: 'Find where a symbol is used' },
  'ancile.code_symbols': { action: 'code.symbols', title: 'List the symbols in a file or the project' },
  'ancile.code_hover': { action: 'code.hover', title: 'Show the type of a symbol' },
  'ancile.code_diagnostics': { action: 'code.diagnostics', title: 'List the errors in a file' },
  'ancile.code_open': { action: 'code.open', title: 'Read more of a function' },
  'ancile.code_search_structure': { action: 'code.search_structure', title: 'Find code by its structure' },
} as const;
export type CodeServedTool = keyof typeof CODE_SERVED_TOOLS;

export interface McpCodeDeps {
  registry: Pick<ToolRegistry, 'get'>;
  /** The notebook's project folder, or null. */
  project(notebookId: string): Promise<Project | null>;
  workspaceId: string;
}

type Gate = (tool: CodeServedTool, resource: string) => Promise<string | null>;

const notebook = z
  .string()
  .min(1)
  .max(100)
  .describe('The notebook whose project folder to look in (ids from ancile.notebooks)');
const place = {
  notebook_id: notebook,
  path: z.string().min(1).max(500).describe('The file, relative to the project folder'),
  line: z.number().int().min(1).describe('The 1-based line'),
  symbol: z.string().max(200).optional().describe('The name as written on that line'),
  column: z.number().int().min(1).optional().describe('1-based column, when there is no single name'),
};
const limit = z.number().int().min(1).max(60).optional().describe('Most items to list');

/** A tool result as the text an app reads. */
function render(r: unknown): string {
  if (typeof r === 'string') return r;
  const o = r as Record<string, unknown> | null;
  if (o && Array.isArray(o.items) && 'source' in o && 'more' in o && 'truncated' in o)
    return renderBriefing(r as Parameters<typeof renderBriefing>[0]);
  if (o && 'errors' in o && 'warnings' in o && Array.isArray(o.items)) {
    const items = o.items as { at: string; severity: string; message: string; line: string | null }[];
    return [
      ...(o.note ? [String(o.note)] : []),
      `${String(o.errors)} errors, ${String(o.warnings)} warnings`,
      ...items.map((i) => `${i.at}  ${i.severity}: ${i.message}${i.line ? `\n  ${i.line}` : ''}`),
      ...(Number(o.more) ? [`${String(o.more)} more not shown.`] : []),
    ].join('\n');
  }
  if (o && typeof o.text === 'string' && 'from' in o)
    return `${String(o.at)}\n${o.text}${o.truncated ? '\n(cut at 80 lines; open the next range)' : ''}`;
  return JSON.stringify(r ?? null);
}

/** Add the six tools to a server for one request. `allowed` is the server's own gate check for this app. */
export function registerCodeTools(server: McpServer, deps: McpCodeDeps, allowed: Gate): void {
  const add = (served: CodeServedTool, tool: string, description: string, shape: z.ZodRawShape) =>
    server.registerTool(
      served,
      { title: CODE_SERVED_TOOLS[served].title, description, inputSchema: shape },
      async (input: Record<string, unknown>, extra: { signal: AbortSignal }) => {
        const spec = deps.registry.get(tool);
        const notebookId = String(input.notebook_id ?? '');
        const project = notebookId ? await deps.project(notebookId) : null;
        if (!spec || !project)
          return {
            content: [
              {
                type: 'text' as const,
                text: 'That notebook has no project folder, so there is no code to look at.',
              },
            ],
            isError: true,
          };
        const { notebook_id: _n, ...args } = input;
        const scope: ToolScope = { workspaceId: deps.workspaceId, notebookId, project };
        const denied = await allowed(served, spec.resource(args, scope));
        if (denied) return { content: [{ type: 'text' as const, text: denied }], isError: true };
        try {
          const out = await spec.execute(args, {
            idempotencyKey: `mcp:${served}`,
            signal: extra.signal,
            scope,
          });
          return { content: [{ type: 'text' as const, text: render(out) }] };
        } catch (e) {
          const err = e as { title?: string; hint?: string; message?: string };
          return {
            content: [
              {
                type: 'text' as const,
                text: err.title ? `${err.title}. ${err.hint ?? ''}`.trim() : (err.message ?? 'That failed.'),
              },
            ],
            isError: true,
          };
        }
      },
    );

  add(
    'ancile.code_definition',
    'code_definition',
    'Find where a symbol is defined in a notebook’s project folder: the declaration with a few lines around it, and a handle for ancile.code_open.',
    { ...place, limit },
  );
  add(
    'ancile.code_references',
    'code_references',
    'Find every place a symbol is used in a notebook’s project folder.',
    { ...place, limit },
  );
  add(
    'ancile.code_symbols',
    'code_symbols',
    'List the symbols in one file (give path), or find symbols by name across the project (give query).',
    {
      notebook_id: notebook,
      path: z.string().max(500).optional().describe('A file to outline'),
      query: z.string().max(200).optional().describe('A name to find across the project'),
      limit,
    },
  );
  add('ancile.code_hover', 'code_hover', 'Show the type and documentation of a symbol.', place);
  add(
    'ancile.code_diagnostics',
    'code_diagnostics',
    'List the errors and warnings the language server reports for one file.',
    { notebook_id: notebook, path: place.path, limit },
  );
  add(
    'ancile.code_open',
    'code_open',
    'Read the lines a handle names (from another code answer), at most 80.',
    { notebook_id: notebook, handle: z.string().min(1).max(500) },
  );
  // CD1b: search by structure, a read. There is no rewrite here, for the same reason as there is no rename.
  add(
    'ancile.code_search_structure',
    'code_search_structure',
    'Find code by its shape in a notebook’s project folder: a pattern written as code, with $NAME for one piece of code and $$$NAME for several, and the language (ts, tsx, js, py, rs, go and others). Each match has its file:line, the code, a few lines around it and what each $NAME stood for. Needs ast-grep turned on in NVX Ancile’s settings.',
    {
      notebook_id: notebook,
      pattern: z
        .string()
        .min(1)
        .max(2000)
        .describe('Code with $NAME and $$$NAME, for example console.log($ARG)'),
      language: z.string().min(1).max(20).describe('ts, tsx, js, jsx, py, rs, go, java, c, cpp and others'),
      path: z.string().max(500).optional().describe('A file or folder to look in; leave out for the project'),
      limit,
    },
  );
}
