/**
 * ------------------------------------------------------------------
 *  Title    |  Resume, handoff and the exported run record
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (3.8, 4, 7) · HO2c
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What a run's record can do after the run: be checked
 *           |  against reality before it resumes (`ResumeCheck`), go to
 *           |  another model (`HandoverRequest`), go to an engine as a
 *           |  versioned export (`RunRecordExport`, `HarnessConsumes`),
 *           |  or seed a new thread so the person can ask the agent
 *           |  that did the work (`AskAgentResult`).
 *  How      |  The checklist is a list of lines, each with what to do.
 *           |  Reality wins: a line says what differs and nothing is
 *           |  patched. The export is data the engine reads as text;
 *           |  each harness declares the parts it takes and the rest is
 *           |  named in one line, never dropped silently.
 *  Note     |  Nothing here grants anything. A grant or an approval in a
 *           |  record is history: every step goes back through
 *           |  permissions/decide on its real arguments.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { RelPath, TaskDecision, TaskFile, TaskItem, TaskNote, TaskSource } from './agent-state';

// ---- the resume check ----

/** What each line of the check is about. A closed list, so the screen and the tests can name every one. */
export const RESUME_CODES = [
  'thread_busy',
  'approval_open',
  'folder_gone',
  'folder_moved',
  'folder_changed',
  'engine_version',
  'file_changed',
  'file_gone',
  'note_head',
  'model_gone',
  'may_have_run',
  'step_asks',
  'step_denied',
  'not_resumable',
  'no_record',
] as const;
export const ResumeCode = z.enum(RESUME_CODES);
export type ResumeCode = z.infer<typeof ResumeCode>;

/**
 * `blocks`: Resume cannot go on until it is dealt with (the folder is gone, the thread is writing).
 * `asks`: the person decides (a file changed, a step may have run); Resume goes on once they have read it.
 */
export const ResumeSeverity = z.enum(['blocks', 'asks']);
export type ResumeSeverity = z.infer<typeof ResumeSeverity>;

export const ResumeLine = z.object({
  code: ResumeCode,
  severity: ResumeSeverity,
  /** What differs, in a sentence. */
  text: z.string(),
  /** What to do about it, in a sentence. */
  todo: z.string(),
  /** The file, step or model it is about, when there is one. */
  subject: z.string().nullable(),
});
export type ResumeLine = z.infer<typeof ResumeLine>;

/** What `permissions/decide` says about a step that would run again, on its real arguments, now. */
export const ResumeStepGate = z.object({
  step: z.number().int().nonnegative(),
  tool: z.string(),
  outcome: z.enum(['allow', 'ask', 'deny']),
  /** Why it asks or is refused, in the gate's words. */
  reason: z.string().nullable(),
});
export type ResumeStepGate = z.infer<typeof ResumeStepGate>;

export const ResumeCheck = z.object({
  run_id: z.string(),
  thread_id: z.string().nullable(),
  checked_at: z.string(),
  /** The run's status when it was checked. */
  status: z.string(),
  /** Nothing differs: Resume can go on without asking. */
  clear: z.boolean(),
  lines: z.array(ResumeLine),
  /** Steps that started and never settled: they may have run. */
  may_have_run: z.array(z.object({ step: z.number().int().nonnegative(), tool: z.string() })),
  /** Each of those steps, put through the gate again on its real arguments. */
  regated: z.array(ResumeStepGate),
  /** The run is waiting for the person (interrupted) and nothing blocks it. */
  can_resume: z.boolean(),
  /** The project folder is gone or moved: Resume asks for the folder instead of guessing. */
  needs_folder: z.boolean(),
});
export type ResumeCheck = z.infer<typeof ResumeCheck>;

/** POST /runs/:id/resume: run the check, and put an interrupted run back in the queue. */
export const ResumeRequest = z
  .object({
    /** The person has read the lines that ask. Lines that block still stop the resume. */
    acknowledged: z.boolean().default(false),
  })
  .strict();
export type ResumeRequest = z.infer<typeof ResumeRequest>;

export const ResumeResult = z.object({
  run_id: z.string(),
  resumed: z.boolean(),
  check: ResumeCheck,
});
export type ResumeResult = z.infer<typeof ResumeResult>;

// ---- the exported record ----

/** The parts of a record an engine can be given. */
export const EXPORT_PARTS = [
  'goal',
  'plan',
  'decisions',
  'files',
  'open_items',
  'next',
  'steps',
  'notes',
  'sources',
  'summary',
] as const;
export const ExportPart = z.enum(EXPORT_PARTS);
export type ExportPart = z.infer<typeof ExportPart>;

export const HARNESS_IDS = ['claude_code', 'gpu_node', 'lab'] as const;
export const HarnessId = z.enum(HARNESS_IDS);
export type HarnessId = z.infer<typeof HarnessId>;

/**
 * Which parts of the record a harness takes in its own form (`native`), and which it is given as text
 * (`as_text`). A part in neither is not given at all, and the line says so. Claude Code takes everything
 * as text in the checkpoint's prefix; a GPU node gets only its task's part.
 */
export const HarnessConsumes = z.object({
  harness: HarnessId,
  native: z.array(ExportPart),
  as_text: z.array(ExportPart),
});
export type HarnessConsumes = z.infer<typeof HarnessConsumes>;

export const HARNESS_CONSUMES: Record<HarnessId, HarnessConsumes> = {
  claude_code: {
    harness: 'claude_code',
    native: [],
    as_text: [
      'goal',
      'plan',
      'decisions',
      'files',
      'open_items',
      'next',
      'steps',
      'notes',
      'sources',
      'summary',
    ],
  },
  // A node runs one task: it is told the goal and the next step, and nothing else of the thread.
  gpu_node: { harness: 'gpu_node', native: ['goal', 'next'], as_text: [] },
  lab: {
    harness: 'lab',
    native: [],
    as_text: ['goal', 'plan', 'decisions', 'files', 'open_items', 'next', 'steps'],
  },
};

export const RUN_RECORD_EXPORT_VERSION = 1;

/** The record of a run as another harness reads it. Ids, hashes, relative paths and short lines; never thread text. */
export const RunRecordExport = z.object({
  v: z.literal(RUN_RECORD_EXPORT_VERSION),
  run_id: z.string(),
  thread_id: z.string(),
  exported_at: z.string(),
  goal: z.string().nullable(),
  plan: z.array(z.string()),
  decisions: z.array(TaskDecision.pick({ what: true, why: true })),
  files: z.array(TaskFile.pick({ path: true, status: true, hash_after: true })),
  open_items: z.array(TaskItem.pick({ kind: true, text: true })),
  next: z.string().nullable(),
  /** Steps that may have run (started, never settled): the engine must not repeat them without asking. */
  may_have_run: z.array(z.object({ step: z.number().int().nonnegative(), tool: z.string().nullable() })),
  notes: z.array(TaskNote.pick({ note_id: true, ref: true })),
  sources: z.array(TaskSource),
  /** The finest model-neutral summary that fits, or null. */
  summary: z.object({ level: z.enum(['page', 'paragraph', 'line']), text: z.string() }).nullable(),
  /** The parts this export holds. Parts a harness does not take are removed before it is sent. */
  parts: z.array(ExportPart),
});
export type RunRecordExport = z.infer<typeof RunRecordExport>;

/** What was given to a harness and how, with the line that names anything given as text or left out. */
export const HandToResult = z.object({
  harness: HarnessId,
  run_id: z.string(),
  export: RunRecordExport,
  consumes: HarnessConsumes,
  /** The record as text, ready for `ClaudeCodeCheckpoint.prefix`; null for a harness that takes it natively. */
  text: z.string().nullable(),
  /** One line, for example "2 open items were given as text". Empty when nothing needed saying. */
  note: z.string(),
  /** Parts the harness does not take and were left out. */
  left_out: z.array(ExportPart),
});
export type HandToResult = z.infer<typeof HandToResult>;

export const HandToRequest = z
  .object({
    harness: HarnessId,
    /** Show what would be given and how, without recording a handoff on the thread. */
    preview: z.boolean().optional(),
    /** SC4: you have seen what the need-to-know check found and send it as it is. */
    send_anyway: z.boolean().optional(),
  })
  .strict();
export type HandToRequest = z.infer<typeof HandToRequest>;

// ---- continue on another model ----

/** POST /threads/:id/handover */
export const HandoverRequest = z
  .object({
    model_id: z.string().min(1).max(200),
    /** Critical handover for this notebook from now on. Absent: the notebook's remembered choice (off at first). */
    critical: z.boolean().optional(),
    run_id: z.string().min(1).max(120),
    rev: z.number().int().nonnegative(),
    /** SC4: you have seen what the need-to-know check found and hand it over as it is. */
    send_anyway: z.boolean().optional(),
  })
  .strict();
export type HandoverRequest = z.infer<typeof HandoverRequest>;

export const HandoverResult = z.object({
  thread_id: z.string(),
  run_id: z.string(),
  to: z.string(),
  critical: z.boolean(),
  /** Tools stay off for the next turn until the person confirms (critical handover only). */
  waiting_for_you: z.boolean(),
  /** The size of summary the target's window reads with the task state, or null when none was needed. */
  summary_level: z.enum(['page', 'paragraph', 'line']).nullable(),
  /** The task state's tokens as the target reads them. */
  state_tokens: z.number().int().nonnegative(),
  /** What the handoff was built from: the task state, or (when that was thin) a summary of the thread. */
  built_from: z.enum(['task_state', 'summary']).optional(),
  /** One plain sentence saying so when it was built from a summary; null otherwise. */
  note: z.string().nullable().optional(),
});
export type HandoverResult = z.infer<typeof HandoverResult>;

/** GET /threads/:id/handover: what is waiting, and the notebook's remembered choice. */
export const HandoverView = z.object({
  thread_id: z.string(),
  run_id: z.string().nullable(),
  /** The remembered choice for this thread's notebook. */
  critical_default: z.boolean(),
  /** A critical handover has been made and not confirmed. */
  waiting: z.object({ to: z.string() }).nullable(),
});
export type HandoverView = z.infer<typeof HandoverView>;

/** The instruction a model gets on a critical handover turn, before the person confirms. */
export const CRITICAL_HANDOVER_INSTRUCTION =
  'This work was handed to you from another model. No tools are offered yet. Restate in a few short lines: the goal, what is still open, and the next step as you understand them from the task state. Do not act. Say what you would do first and wait for the person to confirm.';

// ---- one file of a lab run, put back ----

/** POST /runs/:id/undo-file: put one file a lab run changed back as it was before the run. */
export const UndoFileRequest = z.object({ path: RelPath }).strict();
export type UndoFileRequest = z.infer<typeof UndoFileRequest>;

// ---- ask the agent that did this ----

/** POST /runs/:id/ask */
export const AskAgentResult = z.object({
  thread_id: z.string(),
  /** The run the new thread's task state is a copy of, named in its first message. */
  from_run_id: z.string(),
  notebook_id: z.string().nullable(),
});
export type AskAgentResult = z.infer<typeof AskAgentResult>;
