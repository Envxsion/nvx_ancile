/**
 * ------------------------------------------------------------------
 *  Title    |  Code intelligence: language servers and briefings
 *  Ref      |  CD1a · DESIGN §5.2
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What the Settings card shows for each language server
 *           |  (off, installing, starting, ready, crashed), and the
 *           |  one shape every `code_*` tool answers in: a briefing
 *           |  (the symbol, its signature, a few lines of context, a
 *           |  `file:line` and a handle to open more), so an agent
 *           |  reads one function instead of a whole file.
 *  How      |  Servers are keyed by a closed id. A server is only
 *           |  fetched when the person turns it on (pinned and hashed,
 *           |  the way an engine's runtime is); one already on this
 *           |  computer is offered as "Found on this computer".
 *  Note     |  Output is capped (CODE_BRIEFING_CHARS) and says which
 *           |  source answered: the language server, or a plain text
 *           |  search while the server is not ready.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** The four language servers, and ast-grep (CD1b), which is a search and rewrite tool, not a server. */
export const CodeServerId = z.enum(['typescript', 'python', 'rust', 'go', 'ast-grep']);
export type CodeServerId = z.infer<typeof CodeServerId>;

/** What a row of the Settings card is: a language server, or ast-grep's search and rewrite by code structure. */
export const CodeServerKind = z.enum(['language_server', 'structure_search']);
export type CodeServerKind = z.infer<typeof CodeServerKind>;

/** The states of one server, as the card words them. */
export const CodeServerState = z.enum(['off', 'installing', 'starting', 'ready', 'crashed']);
export type CodeServerState = z.infer<typeof CodeServerState>;

/** Where the program comes from: fetched into NVX Ancile's folder, or one already on this computer. */
export const CodeServerSource = z.enum(['none', 'fetched', 'found']);
export type CodeServerSource = z.infer<typeof CodeServerSource>;

export const CodeServerView = z.object({
  id: CodeServerId,
  /** `structure_search`: ast-grep, which runs when a tool needs it and has no server to start. */
  kind: CodeServerKind,
  name: z.string().max(60),
  /** What it understands, in words: "TypeScript and JavaScript". */
  languages: z.string().max(80),
  state: CodeServerState,
  /** Is it on? Off means nothing runs and nothing is fetched. */
  enabled: z.boolean(),
  /** `found`: a program on this computer's PATH that can be used as it is ("Found on this computer"). */
  found_on_path: z.boolean(),
  source: CodeServerSource,
  /** The pinned version that Turn on fetches. */
  version: z.string().max(40),
  /** Bytes on disk once fetched, from the pins: shown before fetching. Null: nothing to fetch. */
  size_bytes: z.number().int().nonnegative().nullable(),
  /** While installing: bytes fetched so far. */
  fetched_bytes: z.number().int().nonnegative().nullable(),
  /** Project folders with a running server. */
  running: z.number().int().nonnegative(),
  /** Why it is crashed, cannot be turned on here, or failed to install, in one plain line. */
  detail: z.string().max(300).nullable(),
});
export type CodeServerView = z.infer<typeof CodeServerView>;

export const CodeServersView = z.object({ servers: z.array(CodeServerView) });
export type CodeServersView = z.infer<typeof CodeServersView>;

/** Body of POST /code/servers/:id/enable. `found`: use the program on this computer. `fetched`: fetch the pinned copy. */
export const CodeServerEnableRequest = z.object({ source: z.enum(['found', 'fetched']).optional() });
export type CodeServerEnableRequest = z.infer<typeof CodeServerEnableRequest>;

/** Answer of POST /code/servers/:id/enable and /disable: the card after the change. */
export const CodeServerChange = z.object({ server: CodeServerView });
export type CodeServerChange = z.infer<typeof CodeServerChange>;

/** Most characters one answer carries (the briefing is cut, and says so, past it). */
export const CODE_BRIEFING_CHARS = 6000;
/** Most items one answer lists unless the caller asks for fewer or more (to CODE_BRIEFING_MAX_ITEMS). */
export const CODE_BRIEFING_ITEMS = 8;
export const CODE_BRIEFING_MAX_ITEMS = 20;
/** Lines of context either side of a place, and of a body a handle opens. */
export const CODE_CONTEXT_LINES = 2;
export const CODE_OPEN_LINES = 80;

export const CodeBriefingItem = z.object({
  /** The symbol's name, or the word looked for. */
  symbol: z.string().max(200),
  /** "function", "class", "variable", "match" for a text hit. */
  kind: z.string().max(40),
  /** The declaration's own line, trimmed, when the server or the search found one. */
  signature: z.string().max(400).nullable(),
  /** "src/a.ts:12", relative to the project folder, 1-based. */
  at: z.string().max(400),
  /** A few lines around it, numbered. */
  context: z.string().max(1200),
  /** Pass to code_open for more of the same body. */
  handle: z.string().max(500),
  /** CD1b: the matched code, whole, for a structure search (the line above is its first line). */
  node: z.string().max(800).optional(),
  /** CD1b: what each `$NAME` in the pattern stood for in this match. `multi`: a `$$$NAME`, several nodes. */
  captures: z
    .array(z.object({ name: z.string().max(60), text: z.string().max(240), multi: z.boolean() }))
    .max(12)
    .optional(),
});
export type CodeBriefingItem = z.infer<typeof CodeBriefingItem>;

export const CodeBriefing = z.object({
  /** The language server's answer, a plain text search while it is not ready, or ast-grep's structure search. */
  source: z.enum(['language_server', 'text_search', 'ast_grep']),
  /** Which server answered (or would have). */
  server: CodeServerId.nullable(),
  /** One plain line when the answer is not the best one ("The TypeScript server is still starting"). */
  note: z.string().max(300).nullable(),
  items: z.array(CodeBriefingItem),
  /** Items that did not fit. */
  more: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export type CodeBriefing = z.infer<typeof CodeBriefing>;

/** One error a language server reported, as an agent is told after an edit. */
export const CodeDiagnostic = z.object({
  at: z.string().max(400),
  severity: z.enum(['error', 'warning', 'info', 'hint']),
  message: z.string().max(400),
  code: z.string().max(60).nullable(),
  /** The line it is on, trimmed. */
  line: z.string().max(200).nullable(),
});
export type CodeDiagnostic = z.infer<typeof CodeDiagnostic>;

/** Answer of code_diagnostics. Without a ready server there is nothing to list, and `note` says so. */
export const CodeDiagnostics = z.object({
  source: z.enum(['language_server', 'text_search']),
  server: CodeServerId.nullable(),
  note: z.string().max(300).nullable(),
  /** False when the server did not say in time, so the list may be out of date. */
  fresh: z.boolean(),
  errors: z.number().int().nonnegative(),
  warnings: z.number().int().nonnegative(),
  items: z.array(CodeDiagnostic),
  more: z.number().int().nonnegative(),
});
export type CodeDiagnostics = z.infer<typeof CodeDiagnostics>;

/** Answer of code_open: some numbered lines of one file inside the project folder. */
export const CodeOpened = z.object({
  at: z.string().max(400),
  from: z.number().int().positive(),
  to: z.number().int().positive(),
  total_lines: z.number().int().nonnegative(),
  text: z.string().max(16_000),
  truncated: z.boolean(),
});
export type CodeOpened = z.infer<typeof CodeOpened>;

/** Answer of code_rename (and what the approval shows before it): every file it changes. */
export const CodeRenamePlan = z.object({
  from: z.string().max(200),
  to: z.string().max(200),
  files: z.array(z.object({ at: z.string().max(400), edits: z.number().int().positive() })),
  edits: z.number().int().nonnegative(),
  /** A few of the changes as `-old` and `+new` lines, so the person sees what will happen. */
  sample: z.string().max(2000),
  /** True once it was written. */
  applied: z.boolean(),
});
export type CodeRenamePlan = z.infer<typeof CodeRenamePlan>;

/** CD1b: most matches one structure search counts before it stops (and says it stopped). */
export const CODE_STRUCTURE_MAX_MATCHES = 300;
/** CD1b: a rewrite that would change more files or places than this is refused, never done in part. */
export const CODE_REWRITE_MAX_FILES = 200;
export const CODE_REWRITE_MAX_EDITS = 2000;
/** CD1b: changes listed under each file in a rewrite's preview. */
export const CODE_REWRITE_SHOWN_PER_FILE = 6;

/** The languages ast-grep is asked for, by the names it knows (an agent may also say `typescript`, `python`...). */
export const CODE_STRUCTURE_LANGUAGES = [
  'ts',
  'tsx',
  'js',
  'jsx',
  'py',
  'rs',
  'go',
  'java',
  'c',
  'cpp',
  'csharp',
  'kotlin',
  'swift',
  'ruby',
  'php',
  'html',
  'css',
  'json',
  'yaml',
  'bash',
  'lua',
  'scala',
] as const;

/** One change a rewrite would make, as the person is shown it: the line before and after (first line of each). */
export const CodeRewriteChange = z.object({
  line: z.number().int().positive(),
  before: z.string().max(200),
  after: z.string().max(200),
});
export type CodeRewriteChange = z.infer<typeof CodeRewriteChange>;

/** Answer of code_rewrite (and what the approval shows before it): every file it changes, and what changes in each. */
export const CodeRewritePlan = z.object({
  pattern: z.string().max(2000),
  replacement: z.string().max(4000),
  language: z.string().max(20),
  files: z.array(
    z.object({
      at: z.string().max(400),
      edits: z.number().int().positive(),
      /** The first few changes in this file (CODE_REWRITE_SHOWN_PER_FILE); `edits` counts all of them. */
      changes: z.array(CodeRewriteChange).max(CODE_REWRITE_SHOWN_PER_FILE),
    }),
  ),
  edits: z.number().int().nonnegative(),
  /** The same as text, for an approval that shows one block: `-old` and `+new` lines under each file. */
  sample: z.string().max(2400),
  /** True once it was written. */
  applied: z.boolean(),
});
export type CodeRewritePlan = z.infer<typeof CodeRewritePlan>;
