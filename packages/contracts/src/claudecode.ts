/**
 * ------------------------------------------------------------------
 *  Title    |  Works with Claude Code
 *  Ref      |  docs/claude-code.md · DESIGN.md (agents and engines)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes for using the person's own installed Claude
 *           |  Code from NVX Ancile: whether it is installed and signed
 *           |  in, the sessions it has on this computer, and bringing
 *           |  those sessions in as threads that keep going.
 *  How      |  Core reads Claude Code through its official Agent SDK and
 *           |  CLI subcommands (`claude --version`, `claude auth status`),
 *           |  never its credential files. A session imported once is
 *           |  bound to its thread; syncing again adds only what is new.
 *  Note     |  Ancile never offers Claude sign-in itself: signing in is
 *           |  Claude Code's own flow, in its own window.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** Where installing Claude Code got to. */
export const ClaudeCodeInstallState = z.enum(['idle', 'installing', 'installed', 'failed']);
export type ClaudeCodeInstallState = z.infer<typeof ClaudeCodeInstallState>;

/** Settings → Claude Code. */
export const ClaudeCodeSettings = z.object({
  /** Install Claude Code with Anthropic's official installer when it is missing. */
  auto_install: z.boolean().default(true),
  /** Bring every session in as a thread by itself, and keep it in step (on by default). */
  auto_import: z.boolean().default(true),
  /**
   * Folders whose sessions are never brought in: other tools' automated
   * sessions, e.g. the claude-mem plugin's observer sessions. "~" is home.
   */
  exclude_folders: z.array(z.string().min(1).max(500)).max(100).default(['~/.claude-mem', '<temp>']),
  /** Claude Code's own usage reporting to Anthropic (DISABLE_TELEMETRY when off). */
  claude_telemetry: z.boolean().default(true),
  /**
   * How many fact-check judge calls Claude Code may answer at once, across
   * every fact-check (1 to 4). Each is a Claude Code session on your Claude
   * plan; the rest wait their turn.
   */
  factcheck_judges: z.number().int().min(1).max(4).default(1),
});
export type ClaudeCodeSettings = z.infer<typeof ClaudeCodeSettings>;
export const PatchClaudeCodeSettings = ClaudeCodeSettings.partial().strict();

/** GET /claude-code/status */
export const ClaudeCodeStatus = z.object({
  installed: z.boolean(),
  /** e.g. "2.1.286"; null when not installed. */
  version: z.string().nullable(),
  /** The executable Ancile runs. */
  path: z.string().nullable(),
  /** False when the installed version is older than Ancile supports. */
  version_ok: z.boolean(),
  min_version: z.string(),
  signed_in: z.boolean(),
  /** As Claude Code reports it, e.g. "claude.ai", "api_key", "bedrock". Never a secret. */
  auth_method: z.string().nullable(),
  /** e.g. "pro", "max", "team"; null when not reported. */
  plan: z.string().nullable(),
  /** The email Claude Code is signed in as. Shown to the person in Settings only; never logged or sent anywhere. */
  account: z.string().max(320).nullable().optional(),
  /** Claude Code's own folders, as it reports them. */
  projects_dir: z.string().nullable(),
  config_dir: z.string().nullable(),
  install: z.object({
    state: ClaudeCodeInstallState,
    /** What went wrong, in words, when state is "failed". */
    error: z.string().nullable(),
  }),
  /**
   * Whether the installed Claude Code is Anthropic's published build (its
   * checksum against Anthropic's release manifest, and its code signature on
   * Windows and macOS). Sessions are not run through one that failed.
   */
  verification: z
    .object({
      state: z.enum(['unchecked', 'checking', 'verified', 'failed']),
      error: z.string().nullable(),
    })
    .default({ state: 'unchecked', error: null }),
  /** The Agent SDK Ancile drives sessions through: ready, or why not. */
  sdk: z.object({ ready: z.boolean(), version: z.string().nullable(), error: z.string().nullable() }),
  settings: ClaudeCodeSettings,
  /**
   * Why Claude Code is switched off for this whole Core, in plain words (ANCILE_CLAUDE_CODE=off, the
   * test profile). Null or absent: it is on. While set, nothing is detected, imported or run.
   */
  off_reason: z.string().nullable().optional(),
});
export type ClaudeCodeStatus = z.infer<typeof ClaudeCodeStatus>;

/** One Claude Code session on this computer: GET /claude-code/sessions */
export const ClaudeCodeSession = z.object({
  session_id: z.string(),
  /** Its title (custom title, summary, or first prompt), as Claude Code gives it. */
  title: z.string(),
  /** The folder it ran in. */
  cwd: z.string().nullable(),
  /** The folder's last part, for display. */
  project: z.string(),
  /** The cwd no longer exists on disk. */
  cwd_missing: z.boolean(),
  updated_at: z.string(),
  created_at: z.string().nullable(),
  git_branch: z.string().nullable(),
  /** Bytes on disk, a cheap size hint. */
  size_bytes: z.number().int().nonnegative().nullable(),
  /** The thread it was brought into, if any. */
  thread_id: z.string().nullable(),
  /** New messages since the last sync into that thread. */
  behind: z.boolean(),
  /** Written to within the last minute: probably open in a terminal right now. */
  active_elsewhere: z.boolean(),
  /**
   * A Claude Code process NVX Ancile did not start (a terminal, an IDE)
   * has it open right now. A turn from NVX Ancile goes on in a branch.
   */
  open_in_terminal: z.boolean().default(false),
});
export type ClaudeCodeSession = z.infer<typeof ClaudeCodeSession>;

/** POST /claude-code/sessions/import */
export const ImportClaudeCodeSessionsRequest = z
  .object({
    session_ids: z.array(z.string().min(1).max(200)).min(1).max(500),
    /**
     * Where the threads go. Absent: the notebook already bound to the
     * session's folder, else a new notebook named after the folder.
     */
    notebook_id: z.string().nullable().optional(),
  })
  .strict();
export type ImportClaudeCodeSessionsRequest = z.infer<typeof ImportClaudeCodeSessionsRequest>;

export const ImportClaudeCodeSessionsResult = z.object({
  imported: z.array(
    z.object({
      session_id: z.string(),
      thread_id: z.string(),
      /** Messages added by this import (0 when already up to date). */
      added: z.number().int().nonnegative(),
      notebook_id: z.string().nullable(),
    }),
  ),
  failed: z.array(z.object({ session_id: z.string(), title: z.string(), hint: z.string() })),
});
export type ImportClaudeCodeSessionsResult = z.infer<typeof ImportClaudeCodeSessionsResult>;

/**
 * How hard Claude Code thinks. "auto" sends no effort at all, so Claude
 * Code picks its own default for the model (and a session that had an
 * effort set goes back to that default).
 */
export const ClaudeCodeEffort = z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'auto']);
export type ClaudeCodeEffort = z.infer<typeof ClaudeCodeEffort>;

/**
 * A message waiting to go into a coding CLI's session (CC6): it was sent
 * while a turn was running, or while the session was open in a terminal.
 * NVX Ancile never writes alongside a terminal; it waits for the terminal
 * to close, then continues the same session, in queue order. Kept on the
 * thread (ThreadSettings.turn_queue, its own key so a session sync never
 * writes over it), so it survives a restart. Only the computer that queued it sends
 * it (`host`), so a thread synced elsewhere is never answered twice.
 */
export const QueuedTurn = z.object({
  id: z.string(),
  text: z.string().min(1).max(200_000),
  source_ids: z.array(z.string()).max(50).optional(),
  model: z.string().nullable().optional(),
  effort: ClaudeCodeEffort.nullable().optional(),
  image_ids: z.array(z.string().max(60)).max(8).optional(),
  queued_at: z.string(),
  /** What it waits for: the thread's own turn to end, or the terminal holding the session to close. */
  waiting_for: z.enum(['turn', 'terminal']),
  /** The computer that queued it (only it sends the message). */
  host: z.string(),
  /** The last try failed: why, in words. It stays queued until you send, branch or remove it. */
  error: z.object({ title: z.string(), hint: z.string() }).nullable().optional(),
});
export type QueuedTurn = z.infer<typeof QueuedTurn>;

/** The most messages that wait in one thread's queue. */
export const QUEUE_LIMIT = 5;

/**
 * What a thread knows about the Claude Code session behind it. Kept in
 * ThreadSettings.claude_code (see api.ts) and in each mirrored message's
 * provenance as { claude_code: { session_id, uuid } }.
 */
export const ClaudeCodeBinding = z.object({
  session_id: z.string(),
  cwd: z.string().nullable(),
  /** The last Claude Code message uuid mirrored into the thread. */
  last_uuid: z.string().nullable(),
  synced_at: z.string(),
  /**
   * The session's folder was moved or deleted and the thread goes on
   * without files: turns run in an empty folder NVX Ancile keeps, with
   * Claude Code's own tools off. `cwd` stays the folder it came from.
   */
  no_files: z.boolean().optional(),
  /**
   * The next turn starts a new Claude Code session, given the thread so
   * far (the folder was pointed somewhere new, or files were turned off).
   */
  fresh_next: z.boolean().optional(),
  /**
   * Where the thread began: `ancile` for a new session started in NVX
   * Ancile (a new thread in a folder), `import` for a session brought in
   * from Claude Code. Absent on threads from before this was kept, which
   * read as imported.
   */
  started_in: z.enum(['ancile', 'import']).optional(),
  /**
   * Lean sessions: load only the project's own Claude Code settings
   * (its .claude/settings.json and CLAUDE.md), not the person's user
   * plugins, MCP servers or user CLAUDE.md. Saves tokens on every turn.
   * Absent: on for threads started in NVX Ancile, off for imported ones
   * (see claudeCodeLean). Never changes the person's Claude Code files.
   */
  lean: z.boolean().optional(),
  /**
   * CR1: how the bound session was last run. `credit`: with an API key, spending the plan's monthly
   * API credit. Absent or `plan`: on the plan sign-in. A turn that asks for the other way starts a
   * new session (it never resumes across), given the thread so far.
   */
  pay: z.enum(['plan', 'credit']).optional(),
});
export type ClaudeCodeBinding = z.infer<typeof ClaudeCodeBinding>;

/** Whether a thread's Claude Code turns load only the project's settings (ClaudeCodeBinding.lean). */
export const claudeCodeLean = (
  b: Pick<ClaudeCodeBinding, 'lean' | 'started_in'> | null | undefined,
): boolean => b?.lean ?? b?.started_in === 'ancile';

/**
 * What a live Claude Code answer loaded: provenance.claude_code.setup.
 * `first_turn`: the turn started a new session, so its input is the
 * setup's full cost. `full_first_turn_tokens`: the input of the latest
 * first turn that loaded the person's whole setup, when one was recorded.
 */
export const ClaudeCodeSetupReport = z.object({
  lean: z.boolean(),
  first_turn: z.boolean(),
  full_first_turn_tokens: z.number().int().nonnegative().nullable().optional(),
  /** A4: the folder's own settings did not load because the folder is not trusted yet (or changed). */
  folder_untrusted: z.boolean().optional(),
});
export type ClaudeCodeSetupReport = z.infer<typeof ClaudeCodeSetupReport>;

/**
 * The Why panel's line on a lean first turn, or null when there is
 * nothing to say. `input`: the turn's input tokens (cached included).
 */
export function claudeCodeSetupLine(r: ClaudeCodeSetupReport, input: number | null): string | null {
  if (r.folder_untrusted)
    return r.lean
      ? "This folder's Claude Code settings did not load: the folder is not trusted yet, and a lean session loads nothing else."
      : "Only your user Claude Code settings loaded: this folder's own settings wait until you trust the folder.";
  if (!r.lean || !r.first_turn) return null;
  const n = (v: number) => v.toLocaleString('en-GB');
  const full = r.full_first_turn_tokens ?? null;
  if (full !== null && input !== null && full > input)
    return `Lean session: only this project's Claude Code settings loaded. The first turn read ${n(input)} tokens, ${n(full - input)} fewer than a session with your whole setup (${n(full)}).`;
  return "Lean session: only this project's Claude Code settings loaded, not your user plugins, MCP servers or user CLAUDE.md.";
}

/**
 * POST /claude-code/projects/exclude: "Don't bring in this folder". The
 * folder joins exclude_folders, and what already came from it is put
 * away (threads archived, never deleted). Answers ClaudeCodeSettings.
 */
export const ExcludeClaudeCodeFolderRequest = z.object({ cwd: z.string().min(1).max(500) }).strict();
export type ExcludeClaudeCodeFolderRequest = z.infer<typeof ExcludeClaudeCodeFolderRequest>;

/**
 * Folder trust (A4). One thing a folder's own Claude Code settings would
 * run or bring: a hook (its event, and the command or URL), an MCP server
 * (its command or URL), a helper command (apiKeyHelper and the like), an
 * environment variable (name only: a value may hold a secret), a plugin,
 * or a file Claude Code could not read.
 */
export const ClaudeCodeFolderWant = z.object({
  kind: z.enum(['hook', 'server', 'helper', 'env', 'plugin', 'file']),
  name: z.string(),
  detail: z.string(),
  /** Which file names it: .claude/settings.json, .claude/settings.local.json or .mcp.json. */
  file: z.string(),
});
export type ClaudeCodeFolderWant = z.infer<typeof ClaudeCodeFolderWant>;

/**
 * GET /claude-code/threads/:id/folder-trust. `none`: the folder has none
 * of the three files, so its project settings (CLAUDE.md, skills) load as
 * before. `untrusted`: it has them and the person has not trusted it, so
 * a session loads only their user settings and no .mcp.json server.
 * `changed`: trusted once, but the files changed since (asked again).
 * `trusted`: as the person last saw it. `hash` pins what was shown; the
 * trust request carries it back so a folder that changed in between is
 * refused (`claude_code.folder_changed`). `dismissed_at` (GH1e): the
 * person chose "Don't ask again for this folder" for the settings as they
 * are now (the same hash); the folder is still untrusted, and the card
 * stays hidden until a file changes, which is a new hash. Null when not
 * chosen, or when the files have changed since.
 */
export const ClaudeCodeFolderTrust = z.object({
  cwd: z.string(),
  state: z.enum(['none', 'untrusted', 'changed', 'trusted']),
  hash: z.string().nullable(),
  files: z.array(z.string()),
  wants: z.array(ClaudeCodeFolderWant),
  trusted_at: z.string().nullable(),
  dismissed_at: z.string().nullable(),
});
export type ClaudeCodeFolderTrust = z.infer<typeof ClaudeCodeFolderTrust>;

/** POST /claude-code/threads/:id/folder-trust: trust the folder as it was shown (its hash). */
export const TrustClaudeCodeFolderRequest = z.object({ hash: z.string().min(1).max(200) }).strict();
export type TrustClaudeCodeFolderRequest = z.infer<typeof TrustClaudeCodeFolderRequest>;

/**
 * POST /claude-code/threads/:id/folder-trust/dismiss: "Don't ask again for this folder", for the settings
 * as they were shown (their hash). The folder stays untrusted. DELETE on the same path is the way back.
 */
export const DismissClaudeCodeFolderRequest = TrustClaudeCodeFolderRequest;
export type DismissClaudeCodeFolderRequest = z.infer<typeof DismissClaudeCodeFolderRequest>;

/** A folder → notebook binding, so a project's sessions land together. */
export const ClaudeCodeProject = z.object({
  cwd: z.string(),
  notebook_id: z.string(),
});
export type ClaudeCodeProject = z.infer<typeof ClaudeCodeProject>;

/* ---- Live sessions (phase 2) ------------------------------------------------ */

/** Where a command comes from, so the composer can group and explain it. */
export const ClaudeCodeCommandSource = z.enum(['builtin', 'skill', 'plugin', 'mcp', 'custom', 'ancile']);

/**
 * One entry in the composer's "/" list for a Claude Code thread:
 * GET /claude-code/threads/:id/commands. Built from Claude Code's own
 * list for that session (built-ins, skills, plugins, MCP prompts,
 * custom commands), so new commands appear without an Ancile update.
 */
export const ClaudeCodeCommand = z.object({
  /** Without the slash, e.g. "compact", "mcp", "review", "my-skill". */
  name: z.string(),
  description: z.string(),
  /** e.g. "[instructions]" or "low|medium|high|xhigh|max". */
  argument_hint: z.string().nullable(),
  /** Known subcommands or values, for a second level of completion. */
  arguments: z.array(z.object({ value: z.string(), description: z.string().nullable() })).default([]),
  source: ClaudeCodeCommandSource,
  /**
   * "claude": sent to Claude Code as typed. "ancile": NVX Ancile does it
   * better itself (e.g. /mcp opens the MCP screen, /branch branches the
   * thread); `ancile_action` says what.
   */
  handled_by: z.enum(['claude', 'ancile']),
  ancile_action: z
    .enum([
      'open_mcp',
      'open_permissions',
      'open_usage',
      'branch',
      'rewind',
      'new_thread',
      'open_threads',
      'sign_in',
      'open_memory',
      'open_settings',
      'set_model',
      'set_effort',
      'unsupported',
    ])
    .nullable()
    .default(null),
});
export type ClaudeCodeCommand = z.infer<typeof ClaudeCodeCommand>;

/**
 * POST /claude-code/threads: a new thread bound to a new Claude Code
 * session in a folder on this computer. The session itself starts with
 * the thread's first turn (Claude Code names it then).
 */
export const CreateClaudeCodeThreadRequest = z
  .object({
    /**
     * The folder the session runs in: absolute, existing, a directory. Absent: the notebook's project
     * folder (WS3), which needs `notebook_id`.
     */
    cwd: z.string().min(1).max(1000).optional(),
    /** Absent: the notebook bound to the folder, else a new one named after it. */
    notebook_id: z.string().nullable().optional(),
  })
  .strict();
export type CreateClaudeCodeThreadRequest = z.infer<typeof CreateClaudeCodeThreadRequest>;

export const CreateClaudeCodeThreadResult = z.object({
  thread_id: z.string(),
  notebook_id: z.string().nullable(),
  /** The folder as given (Claude Code runs there). */
  cwd: z.string(),
  title: z.string(),
});
export type CreateClaudeCodeThreadResult = z.infer<typeof CreateClaudeCodeThreadResult>;

/**
 * POST /claude-code/threads/:id/folder: the session's folder moved, was
 * renamed or was deleted. Either point the thread at the folder where it
 * is now (absolute, existing, allowed by the notebook's scope), or go on
 * without files. Either way the next turn starts a new Claude Code
 * session, given the thread so far; the new path is kept on the thread.
 */
export const ClaudeCodeFolderRequest = z.union([
  z.object({ cwd: z.string().min(1).max(1000) }).strict(),
  z.object({ without_files: z.literal(true) }).strict(),
]);
export type ClaudeCodeFolderRequest = z.infer<typeof ClaudeCodeFolderRequest>;

export const ClaudeCodeFolderResult = z.object({
  /** The folder the thread runs in now (the one it came from, when without files). */
  cwd: z.string().nullable(),
  no_files: z.boolean(),
});
export type ClaudeCodeFolderResult = z.infer<typeof ClaudeCodeFolderResult>;

/**
 * GET /claude-code/threads/:id/commands. Answers at once: until Claude
 * Code's own list has been read for that folder, `items` holds the
 * built-ins and `partial` is true; ask again shortly for the whole list.
 */
export const ClaudeCodeCommandList = z.object({
  items: z.array(ClaudeCodeCommand),
  partial: z.boolean(),
});
export type ClaudeCodeCommandList = z.infer<typeof ClaudeCodeCommandList>;

/** POST /claude-code/threads/:id/send - one turn in the live session. */
export const SendClaudeCodeRequest = z
  .object({
    text: z.string().min(1).max(200_000),
    /**
     * The message this turn answers from; absent: the thread's active head.
     * null: the start of the session (editing its first message), which
     * starts a new Claude Code session in the same folder, bound to the
     * same thread as a branch.
     */
    parent_id: z.string().nullable().optional(),
    /** Source ids to ground this turn on (the notebook's sources by default). */
    source_ids: z.array(z.string()).max(50).optional(),
    model: z.string().nullable().optional(),
    /** CR1: run this turn with the Anthropic key, on the plan's monthly API credit. */
    credit: z.boolean().optional(),
    effort: ClaudeCodeEffort.nullable().optional(),
    /**
     * "Continue as a branch": fork the session at the parent even when the
     * parent is its latest message, so a session open in Claude Code
     * somewhere else is never written to.
     */
    as_branch: z.boolean().optional(),
    /** Images attached to this turn (docs/images.md); Claude Code receives them as image input. */
    image_ids: z.array(z.string().max(60)).max(8).optional(),
    /**
     * Wait instead of failing or branching (CC6): while the thread is
     * answering, or the session is open in a terminal, the message is
     * queued and goes into the same session when it is free. Without it,
     * a session open elsewhere goes on in a branch by itself, as before.
     */
    queue_if_busy: z.boolean().optional(),
    /** HO2c: hand a run's task record to Claude Code with this turn, as text before the prompt. */
    handoff_run_id: z.string().min(1).max(120).optional(),
    /** CC5: start the session from a handoff pack, as text before the prompt. */
    handoff_pack_id: z.string().min(1).max(120).optional(),
    idempotency_key: z.string().min(8).max(200),
  })
  .strict();
export type SendClaudeCodeRequest = z.infer<typeof SendClaudeCodeRequest>;

/**
 * The answer: the run that streams the turn on the thread's usual event
 * stream, the prompt, and the answer it streams into. The answer is
 * removed again when Claude Code writes nothing under the prompt (a
 * command it answers elsewhere, or a stop before any reply).
 */
export const SendClaudeCodeResult = z.object({
  run_id: z.string(),
  user_message_id: z.string(),
  assistant_message_id: z.string(),
  /** The turn sends Claude Code a digest of other models' turns (docs/engines.md). */
  context_shared: z.boolean().optional(),
  /** What the turn sends, in a line (with context_shared): the thread's context, or only a note on its sources. */
  context_notice: z.string().optional(),
  /**
   * The turn went on in a branch (a fork of the session) by itself:
   * "open_in_terminal", a Claude Code process outside NVX Ancile has the
   * session open, so it is never written to.
   */
  branched: z.enum(['open_in_terminal']).optional(),
});
export type SendClaudeCodeResult = z.infer<typeof SendClaudeCodeResult>;

/** The message waits (queue_if_busy): where it is in the thread's queue. */
export const ClaudeCodeQueuedResult = z.object({
  queued: QueuedTurn,
  /** 1 for the next to go. */
  position: z.number().int().positive(),
});
export type ClaudeCodeQueuedResult = z.infer<typeof ClaudeCodeQueuedResult>;

/** POST /claude-code/threads/:id/messages: a turn that started, or one that waits. */
export const ClaudeCodeSendOutcome = z.union([SendClaudeCodeResult, ClaudeCodeQueuedResult]);
export type ClaudeCodeSendOutcome = z.infer<typeof ClaudeCodeSendOutcome>;

/**
 * Carry a session on in a terminal: the folder and the command to run
 * there. Generic over coding CLIs (Claude Code today; others through
 * their engine adapter).
 */
export const ResumeCommand = z.object({
  /** The CLI it is for, e.g. "claude-code". */
  cli: z.string(),
  cwd: z.string().nullable(),
  /** The command alone, e.g. `claude --resume 1f2e…`. */
  command: z.string(),
  /** Ready to paste into PowerShell, bash or zsh: change folder, then the command. */
  shell: z.string(),
});
export type ResumeCommand = z.infer<typeof ResumeCommand>;

/** GET /claude-code/threads/:id/live */
export const ClaudeCodeLiveState = z.object({
  /** idle: no process; starting; ready; working: a turn is running. */
  state: z.enum(['idle', 'starting', 'ready', 'working']),
  /** Another Claude Code process has the session open; Ancile will not write to it. */
  locked_elsewhere: z.boolean(),
  /**
   * That process was seen running (a terminal, an IDE), not only guessed
   * from a recent write: the next message goes on in a branch by itself.
   */
  open_in_terminal: z.boolean().optional(),
  /** The session's folder is not on this computer any more (moved, renamed or deleted). */
  folder_missing: z.boolean().optional(),
  /** The thread goes on without files (after its folder went missing). */
  no_files: z.boolean().optional(),
  /**
   * Can Claude Code carry this session on from this computer? Anything but
   * "ready" (a notebook opened on a machine without Claude Code, or signed
   * out) shows the thread read-only for Claude Code; another model can
   * still answer it. Absent from an older Core: assume ready.
   */
  availability: z.enum(['ready', 'not_installed', 'signed_out', 'unverified']).optional(),
  model: z.string().nullable(),
  effort: z.string().nullable(),
  permission_mode: z.string().nullable(),
  cwd: z.string().nullable(),
  /** Claude Code's own count of its context, not Ancile's estimate. */
  context: z
    .object({
      used_tokens: z.number().int(),
      max_tokens: z.number().int(),
      percent: z.number(),
      /** Where Claude Code compacts by itself, as a percent of the window; null when it will not. */
      compacts_at: z.number().nullable().optional(),
    })
    .nullable(),
  /** Messages waiting to go into the session (CC6). Absent from an older Core. */
  queue: z.array(QueuedTurn).optional(),
  /** How to carry this session on in a terminal; null before the session exists. */
  resume: ResumeCommand.nullable().optional(),
  /** When the thread last took in the session's transcript; a change means new turns to show. */
  synced_at: z.string().nullable().optional(),
  /** A4: whether the folder's own Claude Code settings load, and what they would run. Absent from an older Core. */
  folder_trust: ClaudeCodeFolderTrust.optional(),
});
export type ClaudeCodeLiveState = z.infer<typeof ClaudeCodeLiveState>;

/**
 * Two notebooks whose folders are the same repository (one repo in two
 * folders: a git worktree, a WSL path and its Windows path, another
 * casing or a link). Never merged by itself: the notebook shows a
 * one-line suggestion until the person chooses.
 *   same_folder:  the paths resolve to one folder
 *   worktree:     git says they share one repository (git-common-dir)
 *   same_history: the same first commit and the same remote
 */
export const SameRepoReason = z.enum(['same_folder', 'worktree', 'same_history']);
export type SameRepoReason = z.infer<typeof SameRepoReason>;

export const SameRepoMatch = z.object({
  notebook_id: z.string(),
  title: z.string(),
  reason: SameRepoReason,
  /** This notebook's folder and the other one's, as Claude Code recorded them. */
  cwd: z.string(),
  other_cwd: z.string(),
  /** The person chose "Show together": the rail keeps the two side by side. */
  together: z.boolean(),
});
export type SameRepoMatch = z.infer<typeof SameRepoMatch>;

/** GET /claude-code/notebooks/:id/same-repo */
export const SameRepoList = z.object({
  items: z.array(SameRepoMatch),
  /**
   * Notebooks can be merged here. False until notebook merge exists
   * (TODO(phase-3): track C), so the Cockpit offers "Show together".
   */
  can_merge: z.boolean(),
});
export type SameRepoList = z.infer<typeof SameRepoList>;

/** POST /claude-code/notebooks/:id/same-repo: the person's choice, remembered for the pair. */
export const SameRepoChoice = z
  .object({
    other_notebook_id: z.string().min(1).max(64),
    choice: z.enum(['keep_apart', 'show_together']),
  })
  .strict();
export type SameRepoChoice = z.infer<typeof SameRepoChoice>;

/** GET /claude-code/notebook-links: notebooks the person chose to show together, in groups. */
export const NotebookLinks = z.object({ groups: z.array(z.array(z.string())) });
export type NotebookLinks = z.infer<typeof NotebookLinks>;

/** The background import of Claude Code sessions, while one runs. */
export const ImportProgress = z
  .object({
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    /** The folder (last part) of the session being brought in now. */
    project: z.string().nullable(),
    /** Waiting while the person types. */
    paused: z.boolean(),
  })
  .strict();
export type ImportProgress = z.infer<typeof ImportProgress>;

/**
 * Where one of Claude Code's own MCP servers is set up: a claude.ai
 * connector, your Claude Code config (user, project or local), a plugin,
 * or somewhere else (managed, enterprise).
 */
export const ClaudeCodeMcpSource = z.enum(['claudeai', 'user', 'project', 'local', 'plugin', 'other']);
export type ClaudeCodeMcpSource = z.infer<typeof ClaudeCodeMcpSource>;

/** One of Claude Code's MCP servers, read-only: its name, where it is set up and how it is. Never its config. */
export const ClaudeCodeMcpServer = z.object({
  /** As Claude Code names it ("claude.ai Vercel", "plugin:design:linear", "supabase"). */
  name: z.string(),
  source: ClaudeCodeMcpSource,
  /** connected, failed, needs-auth, pending or disabled; null when only its config was read. */
  status: z.enum(['connected', 'failed', 'needs-auth', 'pending', 'disabled']).nullable(),
  /** Tools it offers, when Claude Code said. */
  tools: z.number().int().nonnegative().nullable(),
});
export type ClaudeCodeMcpServer = z.infer<typeof ClaudeCodeMcpServer>;

/** GET /claude-code/mcp-servers[?refresh=1]. */
export const ClaudeCodeMcpServers = z.object({
  servers: z.array(ClaudeCodeMcpServer),
  /** status: Claude Code itself said (a session's report); config: only names from its config files. */
  from: z.enum(['status', 'config']).nullable(),
  updated_at: z.string().nullable(),
  /** Claude Code is installed and verified, so it can be asked. */
  can_refresh: z.boolean(),
});
export type ClaudeCodeMcpServers = z.infer<typeof ClaudeCodeMcpServers>;

/** POST /claude-code/threads/:id/rewind-files: put files back to how they were at one of your prompts (SB16). */
export const RewindFilesRequest = z
  .object({
    message_id: z.string().min(1).max(120),
    /** Only list what would be put back. */
    preview: z.boolean().default(false),
  })
  .strict();
export type RewindFilesRequest = z.infer<typeof RewindFilesRequest>;

export const RewindFilesResult = z.object({
  message_id: z.string(),
  preview: z.boolean(),
  files: z.array(z.string()),
});
export type RewindFilesResult = z.infer<typeof RewindFilesResult>;
