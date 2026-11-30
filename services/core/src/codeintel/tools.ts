/**
 * ------------------------------------------------------------------
 *  Title    |  The code tools
 *  Ref      |  CD1a · DESIGN.md §5.2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Seven tools that give every agent code intelligence:
 *           |  code_definition, code_references, code_symbols,
 *           |  code_hover, code_diagnostics, code_open (reads, no
 *           |  asking) and code_rename (a write, asks like a file
 *           |  write). Each answers with a briefing, so an agent
 *           |  reads one function instead of a whole file.
 *  How      |  A tool is a ToolSpec like the file tools: the
 *           |  conductor, the lab's MCP server and Claude Code's all
 *           |  run permissions/decide on `action` and `resource`
 *           |  before execute. The resource is the real file as the
 *           |  file tools name it (`fs:/C:/proj/src/a.ts`), so a grant
 *           |  or a deny written for files applies. `scoped` fills in
 *           |  the notebook's project folder for a call that comes
 *           |  in by MCP, which carries only a notebook. The rename's
 *           |  approval shows the patch (every file, a few changes).
 *  Note     |  Registered last, at the end of the list (wiring/cd1a.ts).
 *           |  `offerToEngines` makes the lab and Claude Code threads
 *           |  see them over Ancile's MCP server.
 * ------------------------------------------------------------------
 */

import { CODE_BRIEFING_MAX_ITEMS } from '@nvx/contracts';
import { virtualOf, type Workspace } from '../tools/builtin/fs';
import type { ToolScope, ToolSpec } from '../tools/registry';
import type { CodeIntel } from './service';

const path = {
  type: 'string',
  description: 'The file, relative to the project folder or absolute inside it.',
};
const line = { type: 'integer', minimum: 1, description: 'The 1-based line number.' };
const symbol = {
  type: 'string',
  description: 'The name as it is written on that line (use this instead of a column).',
};
const column = {
  type: 'integer',
  minimum: 1,
  description: '1-based column, when there is no single name to give.',
};
const limit = (max: number) => ({
  type: 'integer',
  minimum: 1,
  maximum: max,
  description: 'Most items to list. The answer is also capped in size.',
});

const place = { path, line, symbol, column };

export interface CodeToolsDeps {
  service: CodeIntel;
  ws: Workspace;
  /** Fill in a scope's project folder (for a call from MCP, which has a notebook but no project). */
  scoped?: (scope: ToolScope) => Promise<ToolScope>;
  /** Is a language server turned on? A model is offered the tools only then (their schemas cost every turn). */
  anyServerOn?: () => boolean;
}

type Args = Record<string, unknown>;
const asArgs = (a: unknown): Args => (a && typeof a === 'object' ? (a as Args) : {});
const num = (v: unknown): number => Number(v);
const optNum = (v: unknown): number | undefined => (v === undefined || v === null ? undefined : Number(v));
const optStr = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** The code tools, in the order they are registered. */
export function codeTools(d: CodeToolsDeps): ToolSpec[] {
  const { service, ws } = d;
  const resource = (a: unknown, scope?: ToolScope) => `fs:${virtualOf(ws, asArgs(a).path ?? '.', scope)}`;
  const common = {
    source: { kind: 'builtin' } as const,
    offerToEngines: true,
    resource,
    ...(d.scoped && { scoped: d.scoped }),
    ...(d.anyServerOn && { offerWhen: d.anyServerOn }),
  };
  const pos = (a: Args) => ({
    path: String(a.path ?? ''),
    line: num(a.line),
    column: optNum(a.column),
    symbol: optStr(a.symbol),
  });
  const read = {
    ...common,
    tier: 'auto' as const,
    destructive: false,
    readOnly: true,
  };

  return [
    {
      ...read,
      name: 'code_definition',
      action: 'code.definition',
      description:
        'Find where a symbol is defined, with the declaration and a few lines around it. Give the file, the 1-based line and the name as written on that line. Cheaper than reading the file: the answer carries a handle for code_open to see the whole function.',
      inputSchema: {
        type: 'object',
        properties: { ...place, limit: limit(CODE_BRIEFING_MAX_ITEMS) },
        required: ['path', 'line'],
        additionalProperties: false,
      },
      execute: (a, ctx) => service.definition({ ...pos(asArgs(a)), ...limitOf(a) }, ctx.scope),
    },
    {
      ...read,
      name: 'code_references',
      action: 'code.references',
      description:
        'Find every place a symbol is used, each with its line. Give the file, the 1-based line and the name on that line. Use it before changing a function, to see what depends on it.',
      inputSchema: {
        type: 'object',
        properties: { ...place, limit: limit(CODE_BRIEFING_MAX_ITEMS) },
        required: ['path', 'line'],
        additionalProperties: false,
      },
      execute: (a, ctx) => service.references({ ...pos(asArgs(a)), ...limitOf(a) }, ctx.scope),
    },
    {
      ...read,
      name: 'code_symbols',
      action: 'code.symbols',
      description:
        'List the symbols in one file (give path), or find symbols by name across the project (give query). Each has its kind, signature, file:line and a handle for code_open. Use it to see what a file holds without reading it.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { ...path, description: 'A file to outline. Leave out to search the project by name.' },
          query: { type: 'string', description: 'A name, or part of one, to find across the project.' },
          limit: limit(60),
        },
        additionalProperties: false,
      },
      execute: (a, ctx) => {
        const x = asArgs(a);
        return service.symbols(
          {
            ...(optStr(x.path) && { path: optStr(x.path) as string }),
            ...(optStr(x.query) && { query: optStr(x.query) as string }),
            ...limitOf(a),
          },
          ctx.scope,
        );
      },
    },
    {
      ...read,
      name: 'code_hover',
      action: 'code.hover',
      description:
        'Show the type and documentation of a symbol, as the language server would on hover. Give the file, the 1-based line and the name on that line.',
      inputSchema: {
        type: 'object',
        properties: place,
        required: ['path', 'line'],
        additionalProperties: false,
      },
      execute: (a, ctx) => service.hover(pos(asArgs(a)), ctx.scope),
    },
    {
      ...read,
      name: 'code_diagnostics',
      action: 'code.diagnostics',
      description:
        'List the errors and warnings the language server reports for one file as it is on disk. Use it after an edit to check the file still compiles.',
      inputSchema: {
        type: 'object',
        properties: { path, limit: limit(50) },
        required: ['path'],
        additionalProperties: false,
      },
      execute: (a, ctx) =>
        service.diagnostics({ path: String(asArgs(a).path ?? ''), ...limitOf(a) }, ctx.scope),
    },
    {
      ...read,
      name: 'code_open',
      action: 'code.open',
      description:
        'Read the lines a handle names: the handle comes from a code_definition, code_references or code_symbols answer. Reads at most 80 lines, inside the project folder.',
      inputSchema: {
        type: 'object',
        properties: {
          handle: { type: 'string', description: 'A handle exactly as an earlier answer gave it.' },
        },
        required: ['handle'],
        additionalProperties: false,
      },
      // The handle holds the path, so the gate is told about the file it names.
      resource: (a, scope) => {
        const h = /^(.{1,400})#L\d+-L\d+$/.exec(String(asArgs(a).handle ?? ''))?.[1];
        return `fs:${virtualOf(ws, h ?? '.', scope)}`;
      },
      execute: (a, ctx) => service.open({ handle: String(asArgs(a).handle ?? '') }, ctx.scope),
    },
    {
      ...common,
      name: 'code_rename',
      action: 'code.rename',
      tier: 'gated',
      destructive: false,
      description:
        'Rename a symbol everywhere it is used, safely: the language server works out every place, NVX Ancile shows the files it will change and asks first, and nothing is written if any file changed in the meantime. Give the file, the 1-based line, the name on that line and the new name.',
      inputSchema: {
        type: 'object',
        properties: { ...place, new_name: { type: 'string', description: 'The new name.' } },
        required: ['path', 'line', 'new_name'],
        additionalProperties: false,
      },
      // What the approval shows: every file, and a few of the changes. Read only.
      preview: (a, scope) =>
        service.previewRename({ ...pos(asArgs(a)), new_name: String(asArgs(a).new_name ?? '') }, scope),
      execute: (a, ctx) =>
        service.renameSymbol({ ...pos(asArgs(a)), new_name: String(asArgs(a).new_name ?? '') }, ctx.scope),
    },
  ];
}

const limitOf = (a: unknown): { limit?: number } => {
  const n = optNum(asArgs(a).limit);
  return n === undefined || !Number.isFinite(n) ? {} : { limit: n };
};
