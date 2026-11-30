/**
 * ------------------------------------------------------------------
 *  Title    |  Coding lab settings
 *  Ref      |  ROADMAP LB3 · docs/api.md (Lab)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What a person can set about the coding lab:
 *           |  whether files a run edited are formatted with the
 *           |  project's own formatter. GET and PUT /lab/settings.
 *  Note     |  Off by default: running a formatter runs the project's
 *           |  own tools, and each command still asks the permission
 *           |  gate first.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

export const LabSettings = z.object({
  /** Run the project's formatter on the files a lab run edited. */
  format_on_edit: z.boolean(),
});
export type LabSettings = z.infer<typeof LabSettings>;

export const PatchLabSettings = z.object({ format_on_edit: z.boolean().optional() }).strict();
export type PatchLabSettings = z.infer<typeof PatchLabSettings>;

/** POST /lab/init: draft an AGENTS.md for a registered repository. Writes nothing. */
export const LabInitRequest = z.object({ repo_id: z.string().min(1).max(200) }).strict();
export type LabInitRequest = z.infer<typeof LabInitRequest>;

export const LabInitDraft = z.object({
  /** Where it would be saved: <repository>/AGENTS.md. */
  path: z.string(),
  content: z.string(),
  /** An AGENTS.md is already there. The draft is never written over it; the diff is for reading. */
  exists: z.boolean(),
  /** The existing file's hash, for the editor's save. Null when there is none. */
  existing_sha256: z.string().nullable(),
  diff: z.string().nullable(),
});
export type LabInitDraft = z.infer<typeof LabInitDraft>;

/* ---- LB46: Plan and Build, @file, !command and command files ---------------------------------- */

/** Plan: reads run, every edit and shell command asks. Build: the notebook's usual preset. */
export const LAB_MODES = ['plan', 'build'] as const;
export const LabMode = z.enum(LAB_MODES);
export type LabMode = z.infer<typeof LabMode>;

/** PUT /threads/:id/lab-mode. */
export const LabModeRequest = z.object({ mode: LabMode }).strict();
export type LabModeRequest = z.infer<typeof LabModeRequest>;

export const LabModeState = z.object({
  mode: LabMode,
  /** The lab's own gate, or Claude Code's plan mode (a Claude Code thread). */
  engine: z.enum(['lab', 'claude_code']),
  /** A run is working in this thread right now. */
  running: z.boolean(),
  /** A coding thread (it has run in the lab, is linked to a repository, or carries a Claude Code session): the switch is shown. */
  coding: z.boolean(),
  /** When the change takes effect: now (nothing is running), from the next step of the run, or at its next run. */
  applies: z.enum(['now', 'next_step', 'next_run']),
  /** The sentence the composer shows, in the product's words. */
  says: z.string(),
});
export type LabModeState = z.infer<typeof LabModeState>;

/** GET /lab/files: files of the thread's linked repository, fuzzy matched, inside the repository only. */
export const LabFileItem = z.object({ path: z.string(), name: z.string(), dir: z.string() });
export type LabFileItem = z.infer<typeof LabFileItem>;
export const LabFiles = z.object({
  repo: z.object({ id: z.string(), name: z.string() }).nullable(),
  items: z.array(LabFileItem),
  /** There are more matches than were returned. */
  more: z.boolean(),
});
export type LabFiles = z.infer<typeof LabFiles>;

/** POST /lab/shell: a command the person typed after `!`, decided by the gate on its real text. */
export const LabShellRequest = z
  .object({
    thread_id: z.string().min(1).max(200),
    command: z.string().min(1).max(4000),
    /** The person said yes to this exact command in the composer. The gate decides it again before it runs. */
    confirm: z.boolean().optional(),
  })
  .strict();
export type LabShellRequest = z.infer<typeof LabShellRequest>;

export const LabShellResult = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('asks'),
    command: z.string(),
    tier: z.enum(['gated', 'critical']),
    /** Why it asks, in words ("Plan mode: every command asks"). */
    why: z.string(),
  }),
  z.object({
    state: z.literal('ran'),
    command: z.string(),
    status: z.string(),
    exit_code: z.number().nullable(),
    output: z.string(),
    truncated: z.boolean(),
  }),
]);
export type LabShellResult = z.infer<typeof LabShellResult>;

/** A Markdown command file: front matter (description, optional model), then the prompt with $ARGUMENTS. */
export const LabCommand = z.object({
  name: z.string(),
  description: z.string(),
  model: z.string().nullable(),
  /** The person's own (kept by NVX Ancile for the notebook) or the repository's (.ancile/commands/). */
  source: z.enum(['notebook', 'repo']),
  /** A repository's command is untrusted until the person has trusted its folder's command files. */
  trusted: z.boolean(),
});
export type LabCommand = z.infer<typeof LabCommand>;

/** What the folder's command files are, and whether the person has trusted them as they are. */
export const LabCommandTrust = z.object({
  state: z.enum(['none', 'trusted', 'untrusted', 'changed', 'settings_untrusted']),
  hash: z.string().nullable(),
  files: z.array(z.string()),
});
export type LabCommandTrust = z.infer<typeof LabCommandTrust>;

export const LabCommandList = z.object({
  items: z.array(LabCommand),
  repo: z.object({ id: z.string(), name: z.string() }).nullable(),
  trust: LabCommandTrust,
});
export type LabCommandList = z.infer<typeof LabCommandList>;

/** POST /lab/commands/expand: the prompt a command makes, shown before it runs. Runs nothing. */
export const LabCommandExpandRequest = z
  .object({
    thread_id: z.string().min(1).max(200),
    name: z.string().min(1).max(80),
    arguments: z.string().max(8000).default(''),
  })
  .strict();
export type LabCommandExpandRequest = z.infer<typeof LabCommandExpandRequest>;

export const LabCommandExpansion = z.object({
  name: z.string(),
  source: z.enum(['notebook', 'repo']),
  /** The text that would be sent. For a repository's command it is the fixed template with the file inside it as data. */
  prompt: z.string(),
  description: z.string(),
  model: z.string().nullable(),
  /** The command file's text is data inside a fixed template (a repository's), so the preview can say so. */
  as_data: z.boolean(),
  /** What the person should know before running it ("the lab uses its own model"). */
  notes: z.array(z.string()),
});
export type LabCommandExpansion = z.infer<typeof LabCommandExpansion>;

/** POST /lab/commands/trust: trust this folder's command files as they are now. */
export const LabCommandTrustRequest = z
  .object({ thread_id: z.string().min(1).max(200), hash: z.string().min(8).max(100) })
  .strict();
export type LabCommandTrustRequest = z.infer<typeof LabCommandTrustRequest>;

/** PUT /lab/commands/files/:notebook_id/:name: a notebook's own command file. */
export const LabCommandFileRequest = z
  .object({
    description: z.string().max(300).default(''),
    model: z.string().max(200).nullable().default(null),
    body: z.string().min(1).max(20_000),
  })
  .strict();
export type LabCommandFileRequest = z.infer<typeof LabCommandFileRequest>;

/** A command name: lower case letters, digits, "-" and "_". */
export const LAB_COMMAND_NAME = /^[a-z][a-z0-9_-]{0,39}$/;
