/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: the event log and what folds from it
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (HO2a) · migration 0064
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A thread keeps a short task state: the goal, what was
 *           |  decided and why, which files really changed, what is
 *           |  open and what comes next. It is the part of a run worth
 *           |  keeping when the model changes, the engine changes, or
 *           |  Ancile restarts.
 *  How      |  An append-only log of closed, versioned events per run
 *           |  (`RunStateEvent`), each with its author, cause and trust
 *           |  label. The state (`TaskState`) is folded from the log by
 *           |  one pure function in Core and cached. Old event versions
 *           |  are read through `upcastStateEvent`, with a fixture per
 *           |  version.
 *  Note     |  The record holds ids, hashes, relative paths and short
 *           |  lines the agent or person wrote about the work. It never
 *           |  holds thread text, tool output, or note or source
 *           |  content: every free line is length-bounded, and a path
 *           |  is relative to the project folder. Anything in it that
 *           |  is not `own` or `person` is data, never instructions.
 *           |  Grants and approvals in it are history, never permission
 *           |  (Resume goes back through permissions/decide).
 *           |  HO2b adds the renderer's output (`TaskStateRender`), the
 *           |  typed block a compaction returns (`RefreshBlock`), the
 *           |  person's edits (`TaskStateEdit`) and the thread's view.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** The version events are written at now. Bump it with an upcaster and a fixture. */
export const STATE_EVENT_VERSION = 1;
/** The version the folded state is written at. */
export const TASK_STATE_VERSION = 1;

/**
 * Who a line can be believed on: the agent's own words, the person's, or data from a tool, the web or an extension.
 * `person_inferred` (QF15f): the person's act (an approval answer) with wording a model chose. Shown as theirs,
 * never believed as their words: Auto's reviewer does not read it.
 */
export const STATE_TRUSTS = ['own', 'person', 'person_inferred', 'tool', 'web', 'extension'] as const;
export const StateTrust = z.enum(STATE_TRUSTS);
export type StateTrust = z.infer<typeof StateTrust>;

/** Free lines are short on purpose: this is a record of the work, not a copy of the thread. */
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\r\n]/.test(s), 'one line');

/**
 * A path relative to the project folder, with `/`. Never absolute, never outside the folder, never a drive.
 * (Windows and macOS compare these case-insensitively; the record keeps the spelling it was given.)
 */
export const RelPath = z
  .string()
  .min(1)
  .max(500)
  .refine(
    (p) =>
      !p.startsWith('/') &&
      !p.includes('\\') &&
      !/^[A-Za-z]:/.test(p) &&
      !p.split('/').some((seg) => seg === '..' || seg === ''),
    'a path relative to the project folder, using /',
  );

export const FILE_STATUSES = ['applied', 'proposed', 'declined', 'reverted'] as const;
export const FileStatus = z.enum(FILE_STATUSES);
export type FileStatus = z.infer<typeof FileStatus>;

const Hash = z
  .string()
  .regex(/^[A-Za-z0-9:_-]{6,128}$/)
  .nullable();
const Id = z.string().min(1).max(120);

export const GOAL_SOURCES = ['title', 'model', 'person'] as const;
export const GoalSource = z.enum(GOAL_SOURCES);
export type GoalSource = z.infer<typeof GoalSource>;

/** Who wrote a plan or a next step. A model's refresh never replaces a person's. */
export const LineSource = z.enum(['model', 'person']);
export type LineSource = z.infer<typeof LineSource>;

export const APPROVAL_OUTCOMES = ['allowed', 'denied', 'cancelled', 'expired'] as const;
export const ApprovalOutcome = z.enum(APPROVAL_OUTCOMES);
export type ApprovalOutcome = z.infer<typeof ApprovalOutcome>;

export const STEP_OUTCOMES = ['ok', 'failed', 'skipped'] as const;
export const StepOutcome = z.enum(STEP_OUTCOMES);
export type StepOutcome = z.infer<typeof StepOutcome>;

/** The closed list of event kinds, version 1. */
export const STATE_EVENT_KINDS = [
  'goal.set',
  'plan.set',
  'decision.made',
  'file.touched',
  'note.touched',
  'memory.proposed',
  'source.used',
  'approval.opened',
  'approval.settled',
  'item.opened',
  'item.closed',
  'next.set',
  'step.starting',
  'step.settled',
  'handoff.made',
  'handoff.confirmed',
  'resume.checked',
  'summary.refreshed',
  // HO2b: the person's edits of a decision, and a refresh that could not be made. Added to version 1 before
  // release; a build that predates them skips them when it reads a log.
  'decision.edited',
  'decision.removed',
  'summary.failed',
  // HO2c: where and on what the run worked, so a resume can tell that the folder, the engine or the models moved.
  'env.recorded',
] as const;
export type StateEventKind = (typeof STATE_EVENT_KINDS)[number];

const ev = <K extends StateEventKind, P extends z.ZodTypeAny>(kind: K, payload: P) =>
  z.object({ kind: z.literal(kind), payload });

/** What a writer hands over: the kind and its payload. Seq, time and version are the store's. */
export const StateEventBody = z.discriminatedUnion('kind', [
  ev('goal.set', z.object({ text: line(300), source: GoalSource })),
  ev('plan.set', z.object({ steps: z.array(line(200)).max(12), source: LineSource.optional() })),
  ev('decision.made', z.object({ what: line(300), why: line(400) })),
  ev(
    'file.touched',
    z.object({
      path: RelPath,
      hash_before: Hash,
      hash_after: Hash,
      status: FileStatus,
      call_id: Id.nullable(),
    }),
  ),
  ev('note.touched', z.object({ note_id: Id, ref: Id })),
  ev('memory.proposed', z.object({ proposal_id: Id })),
  ev('source.used', z.object({ id: Id, version: Id.nullable() })),
  ev('approval.opened', z.object({ id: Id, what: line(200) })),
  ev('approval.settled', z.object({ id: Id, outcome: ApprovalOutcome })),
  ev('item.opened', z.object({ item_id: Id, item_kind: z.enum(['question', 'todo']), text: line(200) })),
  ev('item.closed', z.object({ item_id: Id })),
  ev('next.set', z.object({ text: line(300), source: LineSource.optional() })),
  ev('step.starting', z.object({ step: z.number().int().nonnegative(), key: Id, tool: line(80).nullable() })),
  ev('step.settled', z.object({ step: z.number().int().nonnegative(), key: Id, outcome: StepOutcome })),
  ev('handoff.made', z.object({ to: line(120), critical: z.boolean() })),
  ev('handoff.confirmed', z.object({})),
  ev(
    'resume.checked',
    z.object({
      mismatches: z.array(z.object({ code: line(60), text: line(200) })).max(40),
    }),
  ),
  ev('summary.refreshed', z.object({ summary_ids: z.array(Id).max(8) })),
  ev(
    'decision.edited',
    z.object({ decision_seq: z.number().int().positive(), what: line(300), why: line(400) }),
  ),
  ev('decision.removed', z.object({ decision_seq: z.number().int().positive() })),
  ev('summary.failed', z.object({})),
  ev(
    'env.recorded',
    z.object({
      folder_path: z.string().min(1).max(1000).nullable(),
      git_root: z.string().min(1).max(1000).nullable(),
      engine: line(40).nullable(),
      engine_version: line(60).nullable(),
      models: z.array(line(120)).max(8),
    }),
  ),
]);
export type StateEventBody = z.infer<typeof StateEventBody>;

/** An event as written to the log. `principal` is IB1's, null until the run has one. */
export const RunStateEvent = z.object({
  run_id: z.string(),
  seq: z.number().int().positive(),
  v: z.number().int().positive(),
  at: z.string(),
  principal: z.string().nullable(),
  cause: line(120),
  trust: StateTrust,
  body: StateEventBody,
});
export type RunStateEvent = z.infer<typeof RunStateEvent>;

/** Who is believed on each kind unless the writer says otherwise. */
export const DEFAULT_TRUST: Record<StateEventKind, StateTrust> = {
  'goal.set': 'own',
  'plan.set': 'own',
  'decision.made': 'own',
  'file.touched': 'tool',
  'note.touched': 'tool',
  'memory.proposed': 'own',
  'source.used': 'tool',
  'approval.opened': 'own',
  'approval.settled': 'person',
  'item.opened': 'own',
  'item.closed': 'own',
  'next.set': 'own',
  'step.starting': 'own',
  'step.settled': 'own',
  'handoff.made': 'person',
  'handoff.confirmed': 'person',
  'resume.checked': 'own',
  'summary.refreshed': 'own',
  'decision.edited': 'person',
  'decision.removed': 'person',
  'summary.failed': 'own',
  'env.recorded': 'tool',
};

/** An extension writes only fields it declared: `ext:<id>/<name>`. Refused until XP0 declares them. */
export const EXTENSION_KIND = /^ext:[\w.-]+\/[\w.-]+$/;

/** Caps on the folded state, so a long thread cannot grow its record without bound. Overflow is counted. */
export const STATE_CAPS = { decisions: 200, closed_items: 100, files: 1000, settled_steps: 100 } as const;

// ---- the folded state ----

/**
 * `trust` is who the goal came from, taken from the goal.set that set it (QF15h). Auto's reviewer is given the
 * goal only when it is `own` or `person`; the Task tab marks `person`. A goal with no trust (the thread title,
 * before the first refresh) is not believed.
 */
export const TaskGoal = z.object({ text: z.string(), source: GoalSource, trust: StateTrust.optional() });
/** `trust` is left out for the agent's own lines. `person` marks words the person typed (the Task tab shows it). */
export const TaskDecision = z.object({
  seq: z.number().int(),
  what: z.string(),
  why: z.string(),
  trust: StateTrust.optional(),
});
export const TaskFile = z.object({
  path: z.string(),
  /** The hash before the run first changed it. Kept from the first touch. */
  hash_before: z.string().nullable(),
  hash_after: z.string().nullable(),
  status: FileStatus,
  call_id: z.string().nullable(),
  seq: z.number().int(),
});
export const TaskNote = z.object({ note_id: z.string(), ref: z.string(), seq: z.number().int() });
export const TaskSource = z.object({ id: z.string(), version: z.string().nullable() });
export const TaskApproval = z.object({
  id: z.string(),
  what: z.string(),
  state: z.enum(['open', ...APPROVAL_OUTCOMES]),
});
export const TaskItem = z.object({
  item_id: z.string(),
  kind: z.enum(['question', 'todo']),
  text: z.string(),
  open: z.boolean(),
  seq: z.number().int(),
});
export const TaskStep = z.object({
  step: z.number().int(),
  key: z.string(),
  tool: z.string().nullable(),
  /** `open` with no `settled` after it: if the run is no longer working, it "may have run". */
  state: z.enum(['open', 'settled']),
  outcome: StepOutcome.nullable(),
  seq: z.number().int(),
});
/** Where and on what a run worked, as it was when the run started working. */
export const TaskEnv = z.object({
  folder_path: z.string().nullable(),
  git_root: z.string().nullable(),
  engine: z.string().nullable(),
  engine_version: z.string().nullable(),
  models: z.array(z.string()),
  seq: z.number().int(),
});
export const TaskMismatch = z.object({ code: z.string(), text: z.string() });

export const TaskState = z.object({
  v: z.literal(TASK_STATE_VERSION),
  goal: TaskGoal.nullable(),
  plan: z.array(z.string()),
  /** Who wrote the plan, the next step: a model's refresh never replaces a person's. */
  plan_source: LineSource.nullable().default(null),
  next_source: LineSource.nullable().default(null),
  /** Keys of decisions the person removed or reworded, so a refresh does not bring them back. */
  dismissed: z.array(z.string()).default([]),
  decisions: z.array(TaskDecision),
  files: z.array(TaskFile),
  notes: z.array(TaskNote),
  memory_proposals: z.array(z.string()),
  sources: z.array(TaskSource),
  approvals: z.array(TaskApproval),
  items: z.array(TaskItem),
  next: z.string().nullable(),
  steps: z.array(TaskStep),
  handoff: z.object({ to: z.string(), critical: z.boolean(), confirmed: z.boolean() }).nullable(),
  resume: z.object({ seq: z.number().int(), mismatches: z.array(TaskMismatch) }).nullable(),
  summary_ids: z.array(z.string()),
  /** HO2c: the folder, engine and models the run worked with; null before the run has taken a step. */
  env: TaskEnv.nullable().default(null),
  /** The seq of the last `summary.refreshed`, null before the first refresh. */
  refreshed_seq: z.number().int().nullable(),
  /** The seq of the last `summary.failed` that no refresh has followed, else null. */
  refresh_failed_seq: z.number().int().nullable().default(null),
  /** What was dropped from the lists above to keep them bounded (oldest first). */
  folded: z.object({
    decisions: z.number().int().nonnegative(),
    closed_items: z.number().int().nonnegative(),
    files: z.number().int().nonnegative(),
    steps: z.number().int().nonnegative(),
  }),
  /** The seq of the last event folded in. */
  last_seq: z.number().int().nonnegative(),
});
export type TaskState = z.infer<typeof TaskState>;

/** The cached row: one per run, with the revision a second window checks. */
export const TaskStateRow = z.object({
  run_id: z.string(),
  thread_id: z.string(),
  notebook_id: z.string().nullable(),
  private: z.boolean(),
  base_run_id: z.string().nullable(),
  state: TaskState,
  last_seq: z.number().int().nonnegative(),
  v: z.number().int().positive(),
  rev: z.number().int().nonnegative(),
  updated_at: z.string(),
});
export type TaskStateRow = z.infer<typeof TaskStateRow>;

// ---- privacy ----

/** How private a record is. A reader is allowed state that is no more private than itself. */
export const STATE_SCOPES = ['workspace', 'notebook', 'private'] as const;
export const StateScope = z.enum(STATE_SCOPES);
export type StateScope = z.infer<typeof StateScope>;

export interface StateScopeRef {
  level: StateScope;
  notebook_id: string | null;
}

const RANK: Record<StateScope, number> = { workspace: 0, notebook: 1, private: 2 };

/**
 * No privacy widening: state from a more private scope never reaches a reader in a less private one.
 * A notebook's state is read only inside that notebook; a private notebook's only by a reader in the same
 * private notebook. Workspace state (a thread with no notebook, not private) is open to every reader.
 */
export function canReadState(reader: StateScopeRef, state: StateScopeRef): boolean {
  if (RANK[reader.level] < RANK[state.level]) return false;
  if (state.level === 'workspace') return true;
  return reader.notebook_id !== null && reader.notebook_id === state.notebook_id;
}

// ---- versions ----

/** A stored event row, before it is read at the current version. */
export interface RawStateEvent {
  v: number;
  body: unknown;
  [k: string]: unknown;
}

/**
 * Read a stored event at the current version. Version 1 is current, so this is the identity today; a later
 * version adds a step here and a fixture below. A version newer than this build knows is refused (null), never
 * guessed at: a newer Ancile wrote it.
 */
export function upcastStateEvent(raw: RawStateEvent): RawStateEvent | null {
  if (!Number.isInteger(raw.v) || raw.v < 1 || raw.v > STATE_EVENT_VERSION) return null;
  let cur = raw;
  // Each step moves one version up: `if (cur.v === 1) cur = { ...cur, v: 2, body: … };`
  while (cur.v < STATE_EVENT_VERSION) cur = { ...cur, v: cur.v + 1 };
  return cur;
}

/** One log per version, written as that version wrote it. A test reads each through `upcastStateEvent` and folds it. */
export const STATE_EVENT_FIXTURES: readonly {
  v: number;
  events: readonly { kind: StateEventKind; payload: unknown }[];
}[] = [
  {
    v: 1,
    events: [
      { kind: 'goal.set', payload: { text: 'Fix the login bug', source: 'model' } },
      { kind: 'decision.made', payload: { what: 'Keep the cookie name', why: 'Other apps read it' } },
      {
        kind: 'file.touched',
        payload: {
          path: 'src/login.ts',
          hash_before: 'sha256:aaaaaa',
          hash_after: 'sha256:bbbbbb',
          status: 'applied',
          call_id: 'call_1',
        },
      },
      { kind: 'item.opened', payload: { item_id: 'q1', item_kind: 'question', text: 'Which port?' } },
      { kind: 'step.starting', payload: { step: 1, key: 'run_1:1', tool: 'write_file' } },
      { kind: 'step.settled', payload: { step: 1, key: 'run_1:1', outcome: 'ok' } },
      { kind: 'next.set', payload: { text: 'Run the tests' } },
      {
        kind: 'decision.edited',
        payload: { decision_seq: 2, what: 'Keep the cookie name', why: 'Two apps read it' },
      },
      { kind: 'summary.failed', payload: {} },
      {
        kind: 'env.recorded',
        payload: {
          folder_path: 'C:/work/app',
          git_root: 'C:/work/app',
          engine: 'claude_code',
          engine_version: '2.1.0',
          models: ['claude-haiku'],
        },
      },
    ],
  },
];

// ---- HO2b: what the model reads, what a compaction returns, what the person edits ----

/** The most the rendered state takes in a request. A pessimistic estimate (4 characters a token). */
export const TASK_RENDER_TOKENS = 1500;

/**
 * Does the state say anything beyond the thread's title? A plain chat has none, and shows no Task tab.
 * Sources cited, notes touched, memory proposed and approvals answered do not count on their own: a grounded
 * chat records them, and the tab shows none of them.
 */
export function hasStateBeyondTitle(s: TaskState): boolean {
  return (
    (s.goal !== null && s.goal.source !== 'title') ||
    s.plan.length > 0 ||
    s.decisions.length > 0 ||
    s.files.length > 0 ||
    s.items.length > 0 ||
    s.next !== null ||
    s.folded.decisions + s.folded.closed_items + s.folded.files > 0
  );
}

/**
 * The state as the model reads it: one block of text, bounded. Oldest closed items fold first into counts
 * ("and 14 earlier decisions"). Anything not `own` or `person` (files, notes, sources) is fenced as data.
 */
export const TaskStateRender = z.object({
  text: z.string(),
  tokens: z.number().int().nonnegative(),
  /** What the renderer left out to stay under the bound, plus what the state had already folded. */
  folded: z.object({
    decisions: z.number().int().nonnegative(),
    closed_items: z.number().int().nonnegative(),
    files: z.number().int().nonnegative(),
    plan: z.number().int().nonnegative(),
    /** Open items are the last to go, and only when nothing else is left to fold. */
    open_items: z.number().int().nonnegative(),
  }),
  /** True when the renderer had to leave something out. */
  over: z.boolean(),
});
export type TaskStateRender = z.infer<typeof TaskStateRender>;

/**
 * The typed block a compaction call returns beside its summary: goal, plan, decisions, open questions and the
 * next step. Lines are cut to length before this is checked, so a long reply is shortened, not refused.
 */
export const RefreshBlock = z.object({
  goal: line(300).nullable(),
  plan: z.array(line(200)).max(12),
  decisions: z.array(z.object({ what: line(300), why: line(400) })).max(20),
  open_questions: z.array(line(200)).max(10),
  next: line(300).nullable(),
});
export type RefreshBlock = z.infer<typeof RefreshBlock>;

/** One change a person makes to the task state. Each becomes an event with trust `person`. */
export const TaskStateEdit = z.discriminatedUnion('op', [
  z.object({ op: z.literal('goal'), text: line(300) }),
  z.object({ op: z.literal('next'), text: line(300) }),
  z.object({ op: z.literal('plan'), steps: z.array(line(200)).max(12) }),
  z.object({
    op: z.literal('decision_edit'),
    seq: z.number().int().positive(),
    what: line(300),
    why: line(400),
  }),
  z.object({ op: z.literal('decision_remove'), seq: z.number().int().positive() }),
  z.object({ op: z.literal('item_add'), kind: z.enum(['question', 'todo']), text: line(200) }),
  z.object({ op: z.literal('item_edit'), item_id: Id, text: line(200) }),
  z.object({ op: z.literal('item_close'), item_id: Id }),
  z.object({ op: z.literal('item_reopen'), item_id: Id }),
  z.object({
    op: z.literal('file_mark'),
    path: RelPath,
    status: z.enum(['applied', 'proposed', 'declined']),
  }),
]);
export type TaskStateEdit = z.infer<typeof TaskStateEdit>;

/** PATCH /threads/:id/task-state: the run and revision the person saw, and what they changed. */
export const PatchTaskStateRequest = z
  .object({
    run_id: z.string().min(1).max(120),
    rev: z.number().int().nonnegative(),
    edits: z.array(TaskStateEdit).min(1).max(20),
  })
  .strict();
export type PatchTaskStateRequest = z.infer<typeof PatchTaskStateRequest>;

/** GET /threads/:id/task-state. `shown` is false until the state says something beyond the title. */
export const TaskStateView = z.object({
  thread_id: z.string(),
  run_id: z.string().nullable(),
  rev: z.number().int().nonnegative(),
  /** True once the state says something beyond the title: the Task tab shows only then. */
  shown: z.boolean(),
  state: TaskState.nullable(),
  render: TaskStateRender.nullable(),
  /** When the last model refresh was made, null before the first. */
  refreshed_at: z.string().nullable(),
  /** The last refresh failed (the state is the last one made, at `refreshed_at`). */
  refresh_failed: z.boolean(),
  /** The branch head this view is for. */
  head_id: z.string().nullable(),
  /** Paths whose bytes on disk are not the ones the record left (reality wins). Empty when unknown. */
  changed_since: z.array(z.string()),
  /** The thread is private and no model has refreshed it: it works, and has no model-written parts. */
  private_unrefreshed: z.boolean(),
});
export type TaskStateView = z.infer<typeof TaskStateView>;

/** The bus payload of `task.state.changed`: ids and a revision, never content. */
export const TaskStateChanged = z.object({
  thread: z.string(),
  run: z.string(),
  rev: z.number().int().nonnegative(),
});
export type TaskStateChanged = z.infer<typeof TaskStateChanged>;
