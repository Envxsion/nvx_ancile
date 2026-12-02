/**
 * ------------------------------------------------------------------
 *  Title    |  Agent tools on the terminal
 *  Ref      |  docs/terminal.md (Output agents can use) · TS3 · SC8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Five tools: terminal_run runs a command in the agent's
 *           |  own tab and returns its result, test_run runs the
 *           |  project's tests and returns the failures,
 *           |  command_output opens a command's full output by range,
 *           |  terminal_read reads a tab by range, and terminal_send
 *           |  types in Your shell.
 *  How      |  Tools never run themselves: the conductor decides every
 *           |  call with permissions/decide on its real arguments
 *           |  first, and again just before it runs.
 *           |    terminal_run   shell.exec  shell:<command>   gated
 *           |    test_run       shell.exec  shell:<command>   gated
 *           |    command_output terminal.output  auto, read only,
 *           |                   this thread's handles only
 *           |    terminal_read  terminal.read  gated, read only
 *           |    terminal_send  shell.exec  shell:<text>  CRITICAL:
 *           |                   asked every time, never remembered,
 *           |                   eased by nothing (decide.ts); the gate
 *           |                   is asked once more before the text is
 *           |                   typed
 *           |  Everything a tool returns has had secrets removed.
 *  Note     |  The working folder is the one the file tools use: the
 *           |  notebook's project folder when it has one (QF15b), else
 *           |  the workspace. A cwd argument may go deeper, never out,
 *           |  not through a link either.
 * ------------------------------------------------------------------
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import {
  AncileError,
  COMMAND_WAIT_DEFAULT_S,
  COMMAND_WAIT_MAX_S,
  OUTPUT_READ_MAX_LINES,
  type OutputRange,
} from '@nvx/contracts';
import { canonicalPathSync } from '../../files/canonical';
import { isInside } from '../../files/confine';
import { isSamePath } from '../../files/pathrules';
import { runnerGrammar } from '../../permissions/auto/grammar';
import { scrub } from '../../permissions/secretGuard';
import type { ToolScope, ToolSpec } from '../../tools/registry';
import type { TerminalManager } from '../manager';
import type { OutputStore } from './handles';
import type { CommandRunner } from './run';

export interface TerminalToolDeps {
  manager: Pick<TerminalManager, 'readLines' | 'typeApproved' | 'list'>;
  store: OutputStore;
  runner: CommandRunner;
  /** The real folder commands start in: the workspace the file tools use, or the notebook's project folder (QF15b). */
  baseDir: (scope?: ToolScope) => string;
}

/* ---- the project's tests ---------------------------------------------------------------------- */

const FILTER_OK = /^[\w ./:@\-*[\]]{1,120}$/;
const NPM_PLACEHOLDER = /no test specified/i;

const readText = (p: string): string | null => {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return null;
  }
};

/** The command that runs a folder's tests, read from its own files; null when nothing says. */
export function detectTestCommand(dir: string, filter?: string): string | null {
  if (filter !== undefined && !FILTER_OK.test(filter))
    throw new AncileError({
      code: 'terminal.filter_invalid',
      title: 'That test filter has characters a command line should not carry.',
      hint: 'Use a file path or a test name: letters, digits, spaces and . / : @ - * [ ] only.',
      status: 400,
      errorClass: 'permanent',
    });
  const q = (f: string) => (/^[\w./:@-]+$/.test(f) ? f : `"${f.replace(/"/g, '')}"`);
  const pkg = readText(join(dir, 'package.json'));
  if (pkg !== null) {
    let script = '';
    try {
      script = String((JSON.parse(pkg) as { scripts?: { test?: unknown } }).scripts?.test ?? '');
    } catch {
      script = '';
    }
    if (script && !NPM_PLACEHOLDER.test(script)) {
      const pm = existsSync(join(dir, 'pnpm-lock.yaml'))
        ? 'pnpm'
        : existsSync(join(dir, 'yarn.lock'))
          ? 'yarn'
          : 'npm';
      const base = `${pm} test`;
      return filter ? (pm === 'npm' ? `${base} -- ${q(filter)}` : `${base} ${q(filter)}`) : base;
    }
  }
  const py = ['pytest.ini', 'tox.ini', 'setup.cfg', 'pyproject.toml'].some((f) => existsSync(join(dir, f)));
  const pyTests = existsSync(join(dir, 'tests')) || existsSync(join(dir, 'test'));
  if (py && (pyTests || /pytest/.test(readText(join(dir, 'pyproject.toml')) ?? '')))
    return `python -m pytest -q${filter ? ` -k ${q(filter)}` : ''}`;
  if (existsSync(join(dir, 'Cargo.toml'))) return `cargo test${filter ? ` ${q(filter)}` : ''}`;
  if (existsSync(join(dir, 'go.mod'))) return `go test ./...${filter ? ` -run ${q(filter)}` : ''}`;
  return null;
}

/* ---- arguments -------------------------------------------------------------------------------- */

const bad = (hint: string) =>
  new AncileError({
    code: 'terminal.range_invalid',
    title: 'That tool call is not valid.',
    hint,
    status: 400,
    errorClass: 'permanent',
  });

const str = (v: unknown, name: string, max: number, required = true): string | undefined => {
  if (v === undefined || v === null) {
    if (required) throw bad(`${name} is required.`);
    return undefined;
  }
  if (typeof v !== 'string' || (required && v.trim() === '') || v.length > max)
    throw bad(`${name} must be text of at most ${max} characters.`);
  return v;
};
const int = (v: unknown, name: string, min: number, max: number): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw bad(`${name} must be a whole number from ${min} to ${max}.`);
  return v;
};
const obj = (raw: unknown): Record<string, unknown> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('The arguments must be an object.');
  return raw as Record<string, unknown>;
};

const RANGE_PROPS = {
  from_line: { type: 'integer', minimum: 1, description: 'First line to read (1-based).' },
  lines: {
    type: 'integer',
    minimum: 1,
    maximum: OUTPUT_READ_MAX_LINES,
    description: 'How many lines from from_line. Default 100.',
  },
  tail: {
    type: 'integer',
    minimum: 1,
    maximum: OUTPUT_READ_MAX_LINES,
    description: 'The last lines. The default when nothing else is chosen (50).',
  },
  around_line: { type: 'integer', minimum: 1, description: 'Read the lines around this line number.' },
  around_error: {
    type: 'integer',
    minimum: 1,
    description: 'Read around the nth error line (1 is the first).',
  },
  context: {
    type: 'integer',
    minimum: 0,
    maximum: OUTPUT_READ_MAX_LINES / 2,
    description: 'Lines each side for around_*. Default 15.',
  },
} as const;

const rangeArgs = (a: Record<string, unknown>) => ({
  ...(int(a.from_line, 'from_line', 1, 1e9) !== undefined && { from_line: a.from_line as number }),
  ...(int(a.lines, 'lines', 1, OUTPUT_READ_MAX_LINES) !== undefined && { lines: a.lines as number }),
  ...(int(a.tail, 'tail', 1, OUTPUT_READ_MAX_LINES) !== undefined && { tail: a.tail as number }),
  ...(int(a.around_line, 'around_line', 1, 1e9) !== undefined && { around_line: a.around_line as number }),
  ...(int(a.around_error, 'around_error', 1, 1e9) !== undefined && {
    around_error: a.around_error as number,
  }),
  ...(int(a.context, 'context', 0, OUTPUT_READ_MAX_LINES / 2) !== undefined && {
    context: a.context as number,
  }),
});

const owner = (ctx: { scope?: ToolScope; runId?: string }) => ({
  threadId: ctx.scope?.threadId ?? null,
  runId: ctx.runId ?? null,
});

/** A folder for a command: the base, or a folder inside it. Never a path that leaves it, through ".." or a link. */
export function cwdOf(base: string, given: string | undefined, roots?: readonly string[]): string {
  const root = resolve(base);
  if (!given || given.trim() === '' || given === '.') return root;
  const clean = given
    .split('\\')
    .join('/')
    .replace(/^\/workspace(?=\/|$)/, '');
  // Folders are compared where they really are (files/canonical.ts): the base may be spelt with a Windows short name
  // or through a link while a path typed or printed by a tool is the real one, and as text the two never match.
  // A folder that is not there yet is read through its nearest parent, and reported below.
  const physicalRoot = canonicalPathSync(root);
  const real =
    isAbsolute(given) && isInside(canonicalPathSync(resolve(given)), physicalRoot) ? resolve(given) : null;
  const dir = real ?? resolve(root, clean.replace(/^\//, ''));
  const physical = canonicalPathSync(dir);
  // QF15e: a project folder that reaches only some of its parts: a folder named here must be one of them
  // (the default, the folder itself, is what the gate reads a command against).
  const reach = (roots ?? []).map((r) => canonicalPathSync(resolve(r)));
  const limited = reach.length > 0 && !reach.some((r) => isSamePath(r, physicalRoot));
  if (!isInside(physical, physicalRoot) || (limited && !reach.some((r) => isInside(physical, r))))
    throw new AncileError({
      code: 'fs.path_escape',
      title: 'That folder is outside the workspace.',
      hint: 'Use a folder inside the workspace or the notebook project folder.',
      status: 403,
      errorClass: 'permanent',
    });
  try {
    if (!statSync(dir).isDirectory()) throw new Error('not a folder');
  } catch {
    throw bad(`The folder ${given} does not exist.`);
  }
  return dir;
}

const safeText = (s: string) => scrub(s).text;

/* ---- the tools -------------------------------------------------------------------------------- */

export function terminalTools(deps: TerminalToolDeps): ToolSpec[] {
  const waitMs = (a: Record<string, unknown>) =>
    (int(a.timeout_s, 'timeout_s', 1, COMMAND_WAIT_MAX_S) ?? COMMAND_WAIT_DEFAULT_S) * 1000;
  const policy = (a: Record<string, unknown>) => {
    if (a.on_prompt === undefined) return 'refuse' as const;
    if (a.on_prompt !== 'refuse' && a.on_prompt !== 'decline')
      throw bad('on_prompt must be refuse or decline.');
    return a.on_prompt;
  };

  const run: ToolSpec = {
    name: 'terminal_run',
    description:
      'Run a shell command in your own terminal tab (the person can watch it). You get the exit code, the errors with file and line, the failing tests and a one-line summary, read from the output of test runners, compilers, linters and package managers. The full output is kept: open any part of it with command_output using the handle. A command that runs past timeout_s returns a handle and keeps running. A command that stops to ask a question is stopped and the question is reported; it is never answered for you (on_prompt: decline answers a plain yes/no question with no).',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The command line, as you would type it.' },
        cwd: {
          type: 'string',
          description: 'A folder inside the workspace to run in. Default: the workspace.',
        },
        timeout_s: {
          type: 'integer',
          minimum: 1,
          maximum: COMMAND_WAIT_MAX_S,
          description: `Seconds to wait before returning a handle. Default ${COMMAND_WAIT_DEFAULT_S}.`,
        },
        on_prompt: {
          type: 'string',
          enum: ['refuse', 'decline'],
          description: 'What to do when it asks a question. Default refuse.',
        },
      },
      required: ['command'],
      additionalProperties: false,
    },
    action: 'shell.exec',
    tier: 'gated',
    destructive: true,
    volatileArgs: ['timeout_s'],
    timeoutMs: (COMMAND_WAIT_MAX_S + 30) * 1000,
    source: { kind: 'builtin' },
    // GH1a: the gate reads the command in the grammar run.ts will hand it to (cmd.exe on Windows, sh elsewhere).
    shell: runnerGrammar(),
    resource: (args) =>
      `shell:${typeof (args as { command?: unknown })?.command === 'string' ? (args as { command: string }).command : ''}`,
    async execute(raw, ctx) {
      const a = obj(raw);
      const command = str(a.command, 'command', 4000) as string;
      return deps.runner.run({
        command,
        cwd: cwdOf(deps.baseDir(ctx.scope), str(a.cwd, 'cwd', 500, false), ctx.scope?.project?.roots),
        owner: owner(ctx),
        title: 'Agent commands',
        waitMs: waitMs(a),
        policy: policy(a),
        signal: ctx.signal,
      });
    },
  };

  const test: ToolSpec = {
    name: 'test_run',
    description:
      "Run this project's tests and get back only what failed: each failing test with its file, line and assertion, the counts, and any compile errors. The command is read from the project (package.json test script, pytest, cargo test or go test) unless you give one. `filter` narrows to a file or test name. The full output is kept under the handle.",
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'A test command to run instead of the detected one.' },
        filter: { type: 'string', description: 'A file path or test name to run only.' },
        cwd: { type: 'string', description: 'A folder inside the workspace. Default: the workspace.' },
        timeout_s: { type: 'integer', minimum: 1, maximum: COMMAND_WAIT_MAX_S },
      },
      additionalProperties: false,
    },
    action: 'shell.exec',
    tier: 'gated',
    destructive: true,
    volatileArgs: ['timeout_s'],
    timeoutMs: (COMMAND_WAIT_MAX_S + 30) * 1000,
    source: { kind: 'builtin' },
    shell: runnerGrammar(),
    resource(raw, scope) {
      // The gate reads the command that will run. Nothing found: a marker, and execute says so.
      try {
        const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
        if (typeof a.command === 'string' && a.command.trim()) return `shell:${a.command}`;
        const dir = cwdOf(
          deps.baseDir(scope),
          typeof a.cwd === 'string' ? a.cwd : undefined,
          scope?.project?.roots,
        );
        const c = detectTestCommand(dir, typeof a.filter === 'string' ? a.filter : undefined);
        return `shell:${c ?? 'test_run (no test command found)'}`;
      } catch {
        return 'shell:test_run (arguments not valid)';
      }
    },
    async execute(raw, ctx) {
      const a = obj(raw);
      const dir = cwdOf(deps.baseDir(ctx.scope), str(a.cwd, 'cwd', 500, false), ctx.scope?.project?.roots);
      const given = str(a.command, 'command', 4000, false);
      const command = given?.trim() ? given : detectTestCommand(dir, str(a.filter, 'filter', 120, false));
      if (!command)
        throw new AncileError({
          code: 'terminal.no_tests_found',
          title: "NVX Ancile found no way to run this project's tests.",
          hint: 'Name the test command in `command`, for example `pnpm test`.',
          status: 404,
          errorClass: 'permanent',
        });
      return deps.runner.run({
        command,
        cwd: dir,
        owner: owner(ctx),
        title: 'Agent commands',
        waitMs: waitMs(a),
        policy: 'refuse',
        signal: ctx.signal,
      });
    },
  };

  const output: ToolSpec = {
    name: 'command_output',
    description:
      'Open the full output of a command you ran (the handle from terminal_run or test_run) by range: from_line and lines, the last lines (tail), or the lines around a line number or the nth error. Returns numbered line positions so you can ask for the next part. wait_s waits up to that many seconds for a command that is still running.',
    inputSchema: {
      type: 'object',
      properties: {
        handle: { type: 'string', description: 'The handle, like cmd_….' },
        ...RANGE_PROPS,
        wait_s: {
          type: 'integer',
          minimum: 1,
          maximum: 60,
          description: 'Wait for a running command to end, up to this long.',
        },
      },
      required: ['handle'],
      additionalProperties: false,
    },
    action: 'terminal.output',
    tier: 'auto',
    destructive: false,
    readOnly: true,
    timeoutMs: 90_000,
    source: { kind: 'builtin' },
    resource: (args) =>
      `terminal:handle/${String((args as { handle?: unknown })?.handle ?? 'unknown')
        .replace(/[^\w-]/g, '_')
        .slice(0, 64)}`,
    async execute(raw, ctx) {
      const a = obj(raw);
      const handle = str(a.handle, 'handle', 80) as string;
      const who = owner(ctx);
      deps.store.get(handle, who);
      const wait = int(a.wait_s, 'wait_s', 1, 60);
      if (wait) await deps.store.waitEnd(handle, wait * 1000);
      const range: OutputRange = deps.store.read(handle, rangeArgs(a), who);
      const h = deps.store.get(handle, who);
      return { handle, command: safeText(h.command), ...range };
    },
  };

  const read: ToolSpec = {
    name: 'terminal_read',
    description:
      "Read part of a terminal tab's output by range (tail, from_line, around_line, around_error), with the exit code and timing of the last command the shell marked. Omit terminal_id for Your shell. Reading the person's terminal asks first. A sign-in tab cannot be read.",
    inputSchema: {
      type: 'object',
      properties: {
        terminal_id: { type: 'string', description: 'A tab id. Omit for Your shell.' },
        ...RANGE_PROPS,
      },
      additionalProperties: false,
    },
    action: 'terminal.read',
    tier: 'gated',
    destructive: false,
    readOnly: true,
    source: { kind: 'builtin' },
    resource: (args) =>
      `terminal:${String((args as { terminal_id?: unknown })?.terminal_id ?? 'your-shell')
        .replace(/[^\w-]/g, '_')
        .slice(0, 64)}`,
    async execute(raw) {
      const a = obj(raw);
      const id = tabId(deps.manager, str(a.terminal_id, 'terminal_id', 80, false));
      const { range, tab } = deps.manager.readLines(id, rangeArgs(a));
      return {
        terminal_id: tab.id,
        title: tab.title,
        state: tab.state,
        running_command: tab.running
          ? { command: tab.running.command ? safeText(tab.running.command) : null, since: tab.running.since }
          : null,
        commands: tab.commands ?? null,
        ...range,
      };
    },
  };

  const send: ToolSpec = {
    name: 'terminal_send',
    description:
      "Type text in the person's own shell, as if they typed it (Enter is added unless enter is false). This is always asked every time and never remembered. Prefer terminal_run, which uses your own tab and asks less. Use this only when the work must happen in the person's shell.",
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Exactly what to type.' },
        terminal_id: { type: 'string', description: 'A shell tab id. Omit for Your shell.' },
        enter: { type: 'boolean', description: 'Press Enter after the text. Default true.' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    action: 'shell.exec',
    tier: 'critical',
    destructive: true,
    source: { kind: 'builtin' },
    resource: (args) =>
      `shell:${typeof (args as { text?: unknown })?.text === 'string' ? (args as { text: string }).text : ''}`,
    async execute(raw, ctx) {
      const a = obj(raw);
      const text = str(a.text, 'text', 60_000) as string;
      const id = tabId(deps.manager, str(a.terminal_id, 'terminal_id', 80, false), true);
      const r = await deps.manager.typeApproved({
        terminalId: id,
        agent: 'default',
        runId: ctx.runId ?? null,
        text: a.enter === false ? text : `${text}\r`,
      });
      if (!r.typed)
        throw new AncileError({
          code: 'terminal.agent_refused',
          title: 'NVX Ancile did not type that',
          hint:
            r.outcome === 'expired'
              ? 'The shell has ended.'
              : 'The gate refused it just before it was typed. Nothing was typed.',
          status: 403,
          errorClass: 'permanent',
        });
      return { typed: true, terminal_id: id, note: 'Typed. Read the result with terminal_read.' };
    },
  };

  return [run, test, output, read, send];
}

/** The tab an id names; none named means the first running shell. */
function tabId(manager: Pick<TerminalManager, 'list'>, given: string | undefined, shellOnly = false): string {
  const tabs = manager.list();
  if (given && given !== 'your-shell') {
    const t = tabs.find((x) => x.id === given);
    if (!t)
      throw new AncileError({
        code: 'terminal.unknown',
        title: 'That terminal is not open any more.',
        hint: 'Omit terminal_id to use Your shell.',
        status: 404,
        errorClass: 'permanent',
      });
    return t.id;
  }
  const shell =
    tabs.find((x) => x.kind === 'shell' && x.state === 'running') ??
    (shellOnly ? undefined : tabs.find((x) => x.kind === 'shell'));
  if (!shell)
    throw new AncileError({
      code: 'terminal.unknown',
      title: 'Your shell is not open.',
      hint: 'Ask the person to open the terminal (Ctrl+`), or use terminal_run.',
      status: 404,
      errorClass: 'permanent',
    });
  return shell.id;
}
