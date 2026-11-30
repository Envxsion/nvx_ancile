/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal: the shapes
 *  Ref      |  ROADMAP.md WS2 · spec WS2 · docs/terminal.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The terminals Core holds (Your shell, and one read-only
 *           |  tab per agent run), the stream a tile reads, the input a
 *           |  tile sends, and the question an agent's request to type
 *           |  in Your shell becomes.
 *  How      |  GET /terminals lists them. POST /terminals opens Your
 *           |  shell. GET /terminals/:id/stream is one SSE stream per
 *           |  terminal, every event carrying its seq so a reconnect or
 *           |  a reload resumes from the ring buffer. POST input and
 *           |  resize are batched by the client. An ask is answered with
 *           |  POST /terminals/:id/asks/:ask.
 *  Note     |  Output is bytes the person's own shell printed. It is
 *           |  held in memory only, never written to disk, and never
 *           |  sent to memory, to a log or to telemetry. A model sees it
 *           |  only through a gated tool read (TS3: terminal_read, or a
 *           |  command an agent ran itself), with secrets removed. An
 *           |  agent can type in Your shell only through an ask that is
 *           |  answered by the person, every time.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** Lines kept per terminal, in memory only. */
export const TERMINAL_SCROLLBACK_LINES = 100_000;
/** A hard cap on what the ring holds however long the lines are. */
export const TERMINAL_SCROLLBACK_MAX_BYTES = 64 * 1024 * 1024;
/** The largest batch of keys one input request may carry. */
export const TERMINAL_INPUT_MAX_BYTES = 64 * 1024;
/** How long an agent's request to type waits for an answer. Not answered means nothing is typed. */
export const TERMINAL_ASK_TTL_MS = 5 * 60_000;
/** The client batches keys this often. */
export const TERMINAL_INPUT_BATCH_MS = 16;

/**
 * shell: Your shell. agent: a read-only tab for an engine's commands. signin (EH1b): an engine's own sign-in
 * program, which the person types in and no agent may type in; it ends when the program does.
 */
export const TerminalKind = z.enum(['shell', 'agent', 'signin']);
export type TerminalKind = z.infer<typeof TerminalKind>;

/* ---- EH1b: what a program says about itself (OSC 7501) ------------------------------------------ */

/**
 * The states a program may report through OSC 7501, the Program Status Protocol (herdr-core, Apache-2.0:
 * README "Status comes from the program" and schema/README.md "Status"; fields as its encoder writes them,
 * `crates/herdr-core/src/status.rs`). `clear` removes what it said. Untrusted: it changes what is shown,
 * never what is allowed.
 */
export const AGENT_STATES = ['idle', 'working', 'done', 'blocked', 'error'] as const;
export const TerminalAgentState = z.enum(AGENT_STATES);
export type TerminalAgentState = z.infer<typeof TerminalAgentState>;
/** Why a blocked program waits, when it says: a permission, a question, or a sign-in. */
export const TerminalAgentBlock = z.enum(['permission', 'question', 'auth']);

/** The newest report a tab's program made about itself. Words are its own, short and never trusted. */
export const TerminalAgent = z.object({
  state: TerminalAgentState,
  kind: TerminalAgentBlock.nullable(),
  /** 0 to 100, when it said. */
  progress: z.number().int().min(0).max(100).nullable(),
  /** Its own name for itself ("codex"), at most 40 characters, control characters removed. */
  app: z.string().max(40).nullable(),
  /** Its own short message, at most 120 characters, control characters removed. Shown on hover only. */
  message: z.string().max(120).nullable(),
  /** When the state last changed (ISO). */
  since: z.string(),
});
export type TerminalAgent = z.infer<typeof TerminalAgent>;

/** Reports a tab takes per second, on average, beyond a short burst; the rest are dropped and counted. */
export const AGENT_REPORTS_PER_SECOND = 4;
/** The burst a tab may send before the average applies. */
export const AGENT_REPORTS_BURST = 8;
/** The longest OSC 7501 sequence read; a longer one is malformed and passes to the screen untouched. */
export const AGENT_REPORT_MAX_BYTES = 4096;

/** Commands the shell's own marks (OSC 133) saw: a count, and how the last one ended. Never the command. */
export const TerminalCommands = z.object({
  started: z.number().int().nonnegative(),
  last_end: z
    .object({
      /** The number of the command that ended (1 is the first started in this tab). */
      n: z.number().int().positive(),
      exit_code: z.number().int().nullable(),
      duration_ms: z.number().int().nonnegative().nullable(),
    })
    .nullable(),
});
export type TerminalCommands = z.infer<typeof TerminalCommands>;

/** A command the terminal is running now, from the shell's own marks (OSC 133). */
export const TerminalRunning = z.object({
  /** Words for "Stop ‹command›?"; null when the shell did not say. */
  command: z.string().nullable(),
  since: z.string(),
});
export type TerminalRunning = z.infer<typeof TerminalRunning>;

export const TerminalAsk = z.object({
  id: z.string(),
  /** Who is asking, in words ("Haiku"). */
  agent: z.string(),
  run_id: z.string().nullable(),
  /** The exact text it wants typed. Shown in the mono face; never trimmed. */
  text: z.string(),
  created_at: z.string(),
});
export type TerminalAsk = z.infer<typeof TerminalAsk>;

export const TerminalInfo = z.object({
  id: z.string(),
  kind: TerminalKind,
  /** "Your shell", or the run's name. */
  title: z.string(),
  /** The folder it opened in; null for an agent tab with none. */
  cwd: z.string().nullable(),
  /** An agent tab: the person can read and copy, never type. */
  read_only: z.boolean(),
  run_id: z.string().nullable(),
  state: z.enum(['running', 'exited']),
  exit_code: z.number().int().nullable(),
  /** Why a shell never started, in a word the tile turns into a sentence. */
  failure: z.enum(['folder_missing', 'shell_failed']).nullable(),
  running: TerminalRunning.nullable(),
  asks: z.array(TerminalAsk),
  /** The newest event's seq, so a tile knows what it has missed. */
  seq: z.number().int().nonnegative(),
  created_at: z.string(),
  /** EH1b: what the program in this tab last said about itself (OSC 7501); null when it said nothing. */
  agent: TerminalAgent.nullable().optional(),
  /** EH1b: the shell's commands, counted (OSC 133). */
  commands: TerminalCommands.optional(),
  /** EH1b: a sign-in tab's engine id. */
  engine_id: z.string().nullable().optional(),
  /** TS3: this tab came back after a restart: a fresh shell in the folder it had. Nothing was run again. */
  restored: z.boolean().optional(),
  /** TS3: the folder it had is gone, so it opened in the home folder instead. */
  restored_folder_missing: z.boolean().optional(),
  /** TS3: how the last command an agent ran in this tab ended (the card under an agent tab). */
  last_result: z
    .lazy(() => TerminalResultCard)
    .nullable()
    .optional(),
});
export type TerminalInfo = z.infer<typeof TerminalInfo>;

export const TerminalHelperState = z.object({
  state: z.enum(['ok', 'missing', 'failed']),
  /** Words for the tile when it is not ok, or, when ok, what a limited shell cannot do (no helper is built). */
  hint: z.string().nullable(),
});
export type TerminalHelperState = z.infer<typeof TerminalHelperState>;

export const TerminalList = z.object({
  items: z.array(TerminalInfo),
  helper: TerminalHelperState,
});
export type TerminalList = z.infer<typeof TerminalList>;

export const OpenTerminalBody = z.object({
  /** Opens in this notebook's project folder, or the home folder when it has none. */
  notebook_id: z.string().nullable().optional(),
  cols: z.number().int().min(1).max(1000).optional(),
  rows: z.number().int().min(1).max(500).optional(),
});
export type OpenTerminalBody = z.infer<typeof OpenTerminalBody>;

/** What the person typed, as text (UTF-8). Escape sequences for arrows and the like are text too. */
export const TerminalInputBody = z.object({ data: z.string().min(1) });
export type TerminalInputBody = z.infer<typeof TerminalInputBody>;

export const TerminalResizeBody = z.object({
  cols: z.number().int().min(1).max(1000),
  rows: z.number().int().min(1).max(500),
});
export type TerminalResizeBody = z.infer<typeof TerminalResizeBody>;

export const TerminalAskAnswer = z.object({ answer: z.enum(['allow', 'deny']) });
export type TerminalAskAnswer = z.infer<typeof TerminalAskAnswer>;

export const TerminalAskOutcome = z.enum(['allowed', 'denied', 'expired', 'refused']);
export type TerminalAskOutcome = z.infer<typeof TerminalAskOutcome>;

/** What the stream carries. `output.data` is base64 of the bytes the shell printed. */
export const TerminalEvent = z.discriminatedUnion('type', [
  z.object({ seq: z.number().int(), type: z.literal('output'), data: z.string() }),
  z.object({ seq: z.number().int(), type: z.literal('exit'), code: z.number().int() }),
  z.object({ seq: z.number().int(), type: z.literal('ask'), ask: TerminalAsk }),
  z.object({
    seq: z.number().int(),
    type: z.literal('ask_done'),
    id: z.string(),
    outcome: TerminalAskOutcome,
  }),
  /**
   * Everything the ring held has been sent: what follows is live. A client ignores what the screen answers
   * to old output (a cursor query, a device report) until this arrives, so a replay never types into the shell.
   */
  z.object({ seq: z.number().int(), type: z.literal('live') }),
  /** The point asked for is older than the ring keeps: clear the screen, the retained lines follow. */
  z.object({ seq: z.number().int(), type: z.literal('reset'), lost: z.boolean() }),
  /** EH1b: the program's own status changed (null: it cleared it, or it ended). */
  z.object({ seq: z.number().int(), type: z.literal('agent'), agent: TerminalAgent.nullable() }),
  /** EH1b: a command started or ended (OSC 133). `n` numbers it; never the command's words or output. */
  z.object({
    seq: z.number().int(),
    type: z.literal('command'),
    phase: z.enum(['started', 'ended']),
    n: z.number().int().positive(),
    exit_code: z.number().int().nullable(),
    duration_ms: z.number().int().nonnegative().nullable(),
  }),
]);
export type TerminalEvent = z.infer<typeof TerminalEvent>;

export const TERMINAL_ERROR_CODES = [
  'terminal.helper_missing',
  'terminal.helper_failed',
  'terminal.folder_missing',
  'terminal.shell_failed',
  'terminal.unknown',
  'terminal.read_only',
  'terminal.exited',
  'terminal.input_too_large',
  'terminal.ask_unknown',
  'terminal.not_local',
  'terminal.agent_refused',
  'terminal.handle_missing',
  'terminal.range_invalid',
  'terminal.no_tests_found',
  'terminal.filter_invalid',
  'terminal.restore_failed',
] as const;

/* ---- TS3: command results agents can use ---------------------------------------------------------- */

/** The most a single read of a handle or a tab returns: lines, and characters. */
export const OUTPUT_READ_MAX_LINES = 200;
export const OUTPUT_READ_MAX_CHARS = 12_000;
/** How long `terminal_run` waits for a command before it hands back a handle and lets it run on (seconds). */
export const COMMAND_WAIT_DEFAULT_S = 60;
export const COMMAND_WAIT_MAX_S = 600;
/** The most errors and failures one result lists; the rest are counted. */
export const COMMAND_FINDINGS_MAX = 25;

/** The format a command's output was read as, or `plain` when no known format matched. */
export const COMMAND_FORMATS = [
  'vitest',
  'jest',
  'pytest',
  'cargo-test',
  'go-test',
  'tsc',
  'rustc',
  'go-build',
  'eslint',
  'biome',
  'ruff',
  'lint',
  'npm',
  'pnpm',
  'pip',
  'uv',
  'cargo',
  'plain',
] as const;
export const CommandFormat = z.enum(COMMAND_FORMATS);
export type CommandFormat = z.infer<typeof CommandFormat>;

/** One error or warning a compiler, linter or package manager printed. */
export const CommandFinding = z.object({
  severity: z.enum(['error', 'warning']),
  file: z.string().nullable(),
  line: z.number().int().positive().nullable(),
  column: z.number().int().positive().nullable(),
  /** The tool's own code (TS2322, E0308, no-unused-vars, ERESOLVE), when it printed one. */
  code: z.string().nullable(),
  /** The tool's own words, in whatever language it printed them. */
  message: z.string(),
});
export type CommandFinding = z.infer<typeof CommandFinding>;

/** One failing test, with where it is and what it asserted. */
export const TestFailure = z.object({
  name: z.string(),
  file: z.string().nullable(),
  line: z.number().int().positive().nullable(),
  /** The assertion or error line ("expected 1 to be 2"). */
  assertion: z.string().nullable(),
});
export type TestFailure = z.infer<typeof TestFailure>;

/** Everything read from a command's output by fixed rules, with no model. */
export const CommandReport = z.object({
  format: CommandFormat,
  /** One sentence the agent can read instead of the output. */
  summary: z.string(),
  counts: z.object({
    passed: z.number().int().nonnegative().nullable(),
    failed: z.number().int().nonnegative().nullable(),
    skipped: z.number().int().nonnegative().nullable(),
    errors: z.number().int().nonnegative().nullable(),
    warnings: z.number().int().nonnegative().nullable(),
  }),
  failures: z.array(TestFailure),
  findings: z.array(CommandFinding),
  /** More failures or findings were found than are listed. */
  more: z.number().int().nonnegative(),
});
export type CommandReport = z.infer<typeof CommandReport>;

export const COMMAND_STATUSES = ['passed', 'failed', 'running', 'needs_input', 'stopped'] as const;
export const CommandStatus = z.enum(COMMAND_STATUSES);
export type CommandStatus = z.infer<typeof CommandStatus>;

/** What `terminal_run` and `test_run` give an agent back. */
export const CommandResult = z.object({
  status: CommandStatus,
  /** null while it runs, or when the process was stopped by a signal. */
  exit_code: z.number().int().nullable(),
  duration_ms: z.number().int().nonnegative(),
  command: z.string(),
  /** Open the full output with `command_output` by range. */
  handle: z.string(),
  lines: z.number().int().nonnegative(),
  report: CommandReport,
  /** The question a command stopped at (`needs_input`), as it printed it. */
  prompt: z.string().nullable(),
  /** Output too short to be worth a handle, or the last lines of a failure with no known format. */
  output: z.string().nullable(),
  /** A secret was removed from this output. */
  redacted: z.boolean(),
});
export type CommandResult = z.infer<typeof CommandResult>;

/** A read of a handle or a tab: numbered lines, with where they sit in the whole. */
export const OutputRange = z.object({
  /** First line returned (1-based), or 0 when no line is returned. */
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** The lines were cut to the read limit; ask again from `to + 1`. */
  truncated: z.boolean(),
  /** Lines at the start were dropped to keep memory bounded, so `from` cannot go below this. */
  first_available: z.number().int().positive(),
  text: z.string(),
  running: z.boolean(),
  exit_code: z.number().int().nullable(),
  redacted: z.boolean(),
});
export type OutputRange = z.infer<typeof OutputRange>;

/** The card a tab shows when the last command an agent ran there ended: one line, and the first few errors. */
export const TerminalResultCard = z.object({
  status: CommandStatus,
  exit_code: z.number().int().nullable(),
  command: z.string().max(300),
  summary: z.string().max(400),
  items: z
    .array(
      z.object({
        file: z.string().nullable(),
        line: z.number().int().positive().nullable(),
        text: z.string().max(300),
      }),
    )
    .max(5),
  /** Failing tests or errors beyond the ones listed. */
  more: z.number().int().nonnegative(),
  /** The question a command stopped at, when it did. */
  prompt: z.string().max(300).nullable(),
});
export type TerminalResultCard = z.infer<typeof TerminalResultCard>;
