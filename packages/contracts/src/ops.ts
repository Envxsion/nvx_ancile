/**
 * Operations (ROADMAP Phase 5): health, logs, traces and replay, the
 * self-diagnostic, automations, apps connected over MCP, and the licence.
 * Core serves these under /api/v1; the Cockpit's admin screens read them.
 */
import { z } from 'zod';
import { AutomationSafety } from './safety';

/* ---- Health ------------------------------------------------------------------ */

export const ServiceHealthView = z.object({
  service: z.string(),
  status: z.enum(['ok', 'degraded', 'down', 'restarting']),
  consecutive_failures: z.number().int(),
  last_ok_at: z.string().nullable(),
  last_error: z.string().nullable(),
  needs_attention: z.boolean(),
  /** What to do, shown with "needs attention". */
  remediation: z.string().nullable().default(null),
  /** Restarts inside the storm window, newest last. */
  restarts: z.array(z.string()).default([]),
  latency_ms: z.number().nullable().default(null),
  /** Whether this service can be restarted from here. */
  restartable: z.boolean().default(false),
});
export type ServiceHealthView = z.infer<typeof ServiceHealthView>;

export const SystemHealth = z.object({
  services: z.array(ServiceHealthView),
  /** none | process | docker: how failed services are brought back. */
  restart_adapter: z.enum(['none', 'process', 'docker']).default('none'),
  interval_s: z.number().int().default(15),
  restart_after: z.number().int().default(3),
});
export type SystemHealth = z.infer<typeof SystemHealth>;

/* ---- Logs -------------------------------------------------------------------- */

export const LogLevel = z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']);
export type LogLevel = z.infer<typeof LogLevel>;

export const LogLine = z.object({
  id: z.number().int(),
  at: z.string(),
  level: LogLevel,
  service: z.string(),
  component: z.string().nullable(),
  trace_id: z.string().nullable(),
  span_id: z.string().nullable(),
  msg: z.string(),
  data: z.record(z.string(), z.unknown()),
});
export type LogLine = z.infer<typeof LogLine>;

export const LogQuery = z.object({
  /** Minimum level. */
  level: LogLevel.optional(),
  service: z.string().optional(),
  component: z.string().optional(),
  trace: z.string().optional(),
  q: z.string().max(200).optional(),
  since: z.string().optional(),
  until: z.string().optional(),
  /** Older than this id (paging back). */
  before: z.coerce.number().int().optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});
export type LogQuery = z.infer<typeof LogQuery>;

export const LogPage = z.object({
  items: z.array(LogLine),
  next_cursor: z.string().nullable(),
  facets: z.object({ services: z.array(z.string()), components: z.array(z.string()) }),
});
export type LogPage = z.infer<typeof LogPage>;

/* ---- Traces and replay ----------------------------------------------------- */

export const SpanView = z.object({
  trace_id: z.string(),
  span_id: z.string(),
  parent_span_id: z.string().nullable(),
  service: z.string(),
  name: z.string(),
  kind: z.string(),
  start_at: z.string(),
  end_at: z.string().nullable(),
  duration_ms: z.number().nullable(),
  status: z.enum(['ok', 'error', 'unset']),
  attrs: z.record(z.string(), z.unknown()),
  events: z.array(z.unknown()),
});
export type SpanView = z.infer<typeof SpanView>;

export const TraceSummary = z.object({
  trace_id: z.string(),
  name: z.string(),
  service: z.string(),
  start_at: z.string(),
  duration_ms: z.number().nullable(),
  status: z.enum(['ok', 'error', 'unset']),
  spans: z.number().int(),
  run_id: z.string().nullable(),
});
export type TraceSummary = z.infer<typeof TraceSummary>;

export const TraceDetail = z.object({
  trace_id: z.string(),
  spans: z.array(SpanView),
  logs: z.array(LogLine),
  runs: z.array(z.object({ id: z.string(), kind: z.string(), status: z.string() })),
});
export type TraceDetail = z.infer<typeof TraceDetail>;

/** One step of a run, as the replay view steps through it. */
export const ReplayStep = z.object({
  n: z.number().int(),
  kind: z.enum([
    'text',
    'reasoning',
    'tool',
    'model',
    'fallback',
    'retrieval',
    'memory',
    'approval',
    'status',
    'other',
  ]),
  title: z.string(),
  detail: z.string().nullable(),
  at: z.string().nullable(),
  /** Run-event seqs that make up this step. */
  seqs: z.array(z.number().int()),
  /** For tool steps: the call and its recorded result. */
  tool: z
    .object({ name: z.string(), args: z.unknown(), ok: z.boolean().nullable(), result: z.unknown() })
    .nullable()
    .default(null),
  /** True when a re-run can start here. */
  rerunnable: z.boolean(),
});
export type ReplayStep = z.infer<typeof ReplayStep>;

export const RunReplay = z.object({
  run_id: z.string(),
  kind: z.string(),
  status: z.string(),
  trace_id: z.string(),
  thread_id: z.string().nullable(),
  message_id: z.string().nullable(),
  model_id: z.string().nullable(),
  steps: z.array(ReplayStep),
  events: z.array(
    z.object({ seq: z.number().int(), type: z.string(), at: z.string().nullable(), data: z.unknown() }),
  ),
});
export type RunReplay = z.infer<typeof RunReplay>;

export const RerunRequest = z
  .object({
    /** Steps before this one are kept as they were; the new model continues from here. */
    from_step: z.number().int().min(0),
    model: z.string().optional(),
  })
  .strict();
export type RerunRequest = z.infer<typeof RerunRequest>;

/* ---- Self-diagnostic ------------------------------------------------------- */

export const DiagnosticCheck = z.object({
  id: z.string(),
  group: z.enum(['data', 'services', 'models', 'memory', 'security', 'system']),
  title: z.string(),
  status: z.enum(['pending', 'running', 'passed', 'warned', 'failed', 'skipped']),
  detail: z.string().nullable(),
  fix: z.string().nullable(),
  ms: z.number().nullable(),
});
export type DiagnosticCheck = z.infer<typeof DiagnosticCheck>;

export const DiagnosticRun = z.object({
  id: z.string(),
  status: z.enum(['running', 'passed', 'failed']),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  checks: z.array(DiagnosticCheck),
});
export type DiagnosticRun = z.infer<typeof DiagnosticRun>;

/* ---- Automations ----------------------------------------------------------- */

/** Built-in jobs come from config/automations.yaml; your own are made in Admin → Automations. */
export const AutomationOrigin = z.enum(['builtin', 'user']);
export type AutomationOrigin = z.infer<typeof AutomationOrigin>;

/**
 * What your own automations can do. Each is built on something Core already
 * does: a turn in a new thread, a flow answering a message, the stale-link
 * check, a notification.
 */
export const UserAutomationKind = z.enum([
  'ask_model',
  'run_flow',
  'recheck_sources',
  'notify',
  'webhook',
  'append_note',
  'export',
]);
export type UserAutomationKind = z.infer<typeof UserAutomationKind>;

/**
 * A3: what can start an automation besides its schedule. A new source finished indexing, an answer finished,
 * a fact-check did not hold, a node went idle. The check is plain code: no model runs to decide whether to start.
 */
export const AutomationEvent = z.enum([
  'source_added',
  'answer_finished',
  'fact_check_failed',
  'node_idle',
  // NK2b: a note in the notebook was made or changed (by you, an agent, or another program).
  'note_changed',
]);
export type AutomationEvent = z.infer<typeof AutomationEvent>;

export const AutomationEventTrigger = z
  .object({
    event: AutomationEvent,
    /** Only events from this notebook; null for any. */
    notebook_id: z.string().min(1).nullable().default(null),
    /** A burst becomes one run: it starts this long after the last event of the burst. */
    debounce_seconds: z.number().int().min(5).max(3_600).default(60),
    /** Most runs a day (the empty-queue check and daily cap of a recurring worker). */
    daily_cap: z.number().int().min(1).max(500).default(20),
  })
  .strict();
export type AutomationEventTrigger = z.infer<typeof AutomationEventTrigger>;
const triggerField = { trigger: AutomationEventTrigger.optional() };

const AutomationPrompt = z.string().trim().min(1).max(8_000);

/**
 * AU1: where the answer of an ask or flow automation goes. A new thread each time (the default),
 * one thread that every run adds to (made on the first run, so `thread_id` is null until then), or
 * a note in a notebook (the run is grounded in that notebook and uses only what it allows).
 */
export const AutomationOutput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('new_thread') }).strict(),
  z.object({ kind: z.literal('one_thread'), thread_id: z.string().min(1).nullable().default(null) }).strict(),
  z.object({ kind: z.literal('notebook_note'), notebook_id: z.string().min(1) }).strict(),
]);
export type AutomationOutput = z.infer<typeof AutomationOutput>;
export const NEW_THREAD_OUTPUT: AutomationOutput = { kind: 'new_thread' };

/** Ask a model on a schedule: the answer goes where `output` says, with this message sent in it. */
export const AskModelConfig = z
  .object({
    prompt: AutomationPrompt,
    /** Ground the answer in this notebook's sources. */
    notebook_id: z.string().min(1).nullable().default(null),
    /** A chat model's id; null for the default model. */
    model: z.string().min(1).nullable().default(null),
    output: AutomationOutput.default(NEW_THREAD_OUTPUT),
    /** AU1: say nothing when the answer is the same as the last run's. */
    only_if_changed: z.boolean().default(false),
    /** RF1c: wait for a provider's published off-peak hours (efficiency/offpeak.ts). Run now never waits. */
    off_peak: z.boolean().optional(),
    /** RF1c: never wait, even with off_peak set (for an agent that makes automations). */
    urgent: z.boolean().optional(),
    ...triggerField,
  })
  .strict();
export type AskModelConfig = z.infer<typeof AskModelConfig>;

/** Run a flow on a schedule: like ask_model, answered through this flow. */
export const RunFlowConfig = z
  .object({
    flow_id: z.string().min(1),
    prompt: AutomationPrompt,
    notebook_id: z.string().min(1).nullable().default(null),
    output: AutomationOutput.default(NEW_THREAD_OUTPUT),
    only_if_changed: z.boolean().default(false),
    off_peak: z.boolean().optional(),
    urgent: z.boolean().optional(),
    ...triggerField,
  })
  .strict();
export type RunFlowConfig = z.infer<typeof RunFlowConfig>;

/** Re-check one notebook's web sources for changes. */
export const RecheckSourcesConfig = z.object({ notebook_id: z.string().min(1), ...triggerField }).strict();
export type RecheckSourcesConfig = z.infer<typeof RecheckSourcesConfig>;

/** A reminder in the notification centre. */
export const NotifyConfig = z
  .object({
    title: z.string().trim().min(1).max(120),
    body: z.string().trim().max(1_000).default(''),
    ...triggerField,
  })
  .strict();
export type NotifyConfig = z.infer<typeof NotifyConfig>;

/**
 * A3: send a small message to a web address you name. https only; the gate decides it at run time as a send
 * to another computer, so a private notebook's data never goes.
 */
export const WebhookConfig = z
  .object({
    url: z.string().trim().url().max(2_000).startsWith('https://'),
    /** Plain text sent as the body. {{event}} and {{notebook}} are filled in. Never put a secret here. */
    body: z.string().max(4_000).default(''),
    ...triggerField,
  })
  .strict();
export type WebhookConfig = z.infer<typeof WebhookConfig>;

/** A3: add a line of text to a note in a notebook (made on the first run, one note for every run). */
export const AppendNoteConfig = z
  .object({
    notebook_id: z.string().min(1),
    note_title: z.string().trim().min(1).max(120),
    text: z.string().trim().min(1).max(4_000),
    ...triggerField,
  })
  .strict();
export type AppendNoteConfig = z.infer<typeof AppendNoteConfig>;

/** A3: export one notebook (EX1) to your exports folder. */
export const ExportConfig = z.object({ notebook_id: z.string().min(1), ...triggerField }).strict();
export type ExportConfig = z.infer<typeof ExportConfig>;

/** The config schema for each kind of automation you can make. */
export const UserAutomationConfig = {
  ask_model: AskModelConfig,
  run_flow: RunFlowConfig,
  recheck_sources: RecheckSourcesConfig,
  notify: NotifyConfig,
  webhook: WebhookConfig,
  append_note: AppendNoteConfig,
  export: ExportConfig,
} as const satisfies Record<UserAutomationKind, z.ZodTypeAny>;

/**
 * A3: what "Test run" shows. It changes nothing: no thread, note, file, request, spend or notification. Each step
 * is one plain line; `ok` false is something that would stop the real run. `sample` is the pinned event it used.
 */
export const AutomationTestRun = z.object({
  would_run: z.boolean(),
  steps: z.array(z.object({ ok: z.boolean(), text: z.string() })),
  sample: z.object({ event: AutomationEvent, notebook: z.string(), what: z.string() }).nullable(),
  changed_nothing: z.literal(true),
});
export type AutomationTestRun = z.infer<typeof AutomationTestRun>;

/** POST /automations/:id/test-run. `event` pins the sample an event-triggered automation is tried with. */
export const TestRunRequest = z.object({ event: AutomationEvent.optional() }).strict();
export type TestRunRequest = z.infer<typeof TestRunRequest>;

/** One setting of a built-in job that can be changed from Admin. */
export const AutomationOption = z.object({
  key: z.string(),
  label: z.string(),
  hint: z.string().nullable(),
  /** integer: a whole number within min..max; boolean: a switch; choice: one of `choices`. */
  type: z.enum(['integer', 'boolean', 'choice']),
  min: z.number().nullable(),
  max: z.number().nullable(),
  /** Shown after the field: "days", "hours", "%". */
  unit: z.string().nullable(),
  default: z.union([z.number(), z.boolean(), z.string()]),
  /** For a choice: the values it takes, with their words. */
  choices: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
});
export type AutomationOption = z.infer<typeof AutomationOption>;

/**
 * The switch and settings of the built-in jobs that run inside the knowledge
 * service. Core owns them (core.automations) and sends the whole set with
 * PUT /kn/v1/maintenance/automations at start and after every change; the
 * knowledge service keeps the last set it was sent, so a restart of either
 * keeps them. Mirrored in services/knowledge/ancile_knowledge/automations.py.
 */
export const KnowledgeAutomations = z
  .object({
    auto_tag_sources: z.object({ enabled: z.boolean(), max_tags: z.number().int().min(1).max(20) }).strict(),
    duplicate_sources: z
      .object({ enabled: z.boolean(), near_duplicate_percent: z.number().int().min(50).max(100) })
      .strict(),
    stale_sources: z
      .object({ enabled: z.boolean(), url_stale_after_days: z.number().int().min(1).max(365) })
      .strict(),
    /** SR4: a small local model writes the line that situates each passage, in quiet moments. */
    chunk_context: z
      .object({ enabled: z.boolean(), per_day: z.number().int().min(100).max(50_000) })
      .strict(),
  })
  .strict();
export type KnowledgeAutomations = z.infer<typeof KnowledgeAutomations>;

/** What the knowledge service does before Core has sent anything: today's behaviour. */
export const DEFAULT_KNOWLEDGE_AUTOMATIONS: KnowledgeAutomations = {
  auto_tag_sources: { enabled: true, max_tags: 5 },
  duplicate_sources: { enabled: true, near_duplicate_percent: 90 },
  stale_sources: { enabled: true, url_stale_after_days: 7 },
  chunk_context: { enabled: true, per_day: 3000 },
};

export const AutomationView = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  origin: AutomationOrigin,
  /** The built-in job's id, or what your own automation does (UserAutomationKind). */
  kind: z.string(),
  /** Cron jobs run on a schedule; the others run on events (after a turn, on ingest). */
  trigger: z.enum(['schedule', 'event']),
  cron: z.string().nullable(),
  schedule_words: z.string().nullable(),
  /** Built-in: the schedule in automations.yaml, for Reset to default. Null for your own. */
  default_cron: z.string().nullable(),
  /** Built-in: the schedule or settings were changed here (Reset to default undoes it). */
  customised: z.boolean(),
  config: z.record(z.string(), z.unknown()),
  /** Built-in: the settings that can be changed (empty when there are none). */
  options: z.array(AutomationOption),
  /** Set when the job cannot run until something is configured; it is not run meanwhile. */
  setup: z.object({ title: z.string(), hint: z.string() }).nullable(),
  enabled: z.boolean(),
  last_run_at: z.string().nullable(),
  last_status: z.enum(['succeeded', 'failed', 'skipped', 'running']).nullable(),
  last_error: z.string().nullable(),
  /** What the last run did, in a sentence, and where to see it (a thread, a notebook). */
  last_detail: z.string().nullable(),
  last_href: z.string().nullable(),
  last_duration_ms: z.number().nullable(),
  next_run_at: z.string().nullable(),
  runs: z.number().int(),
});
export type AutomationView = z.infer<typeof AutomationView>;

const AutomationTitle = z.string().trim().min(1).max(80);
const AutomationCron = z.string().trim().min(1).max(120);
const createBase = {
  title: AutomationTitle,
  /** A3: omit for an automation that starts on an event (config.trigger). Exactly one of the two. */
  cron: AutomationCron.optional(),
  enabled: z.boolean().default(true),
  /** SC3b: your words for what it is for, and your decision to save it anyway, after a harm check. */
  safety: AutomationSafety.optional(),
};

/** POST /automations: one of your own. Core checks the schedule (automation.bad_schedule). */
export const CreateAutomationRequest = z.discriminatedUnion('kind', [
  z.object({ ...createBase, kind: z.literal('ask_model'), config: AskModelConfig }).strict(),
  z.object({ ...createBase, kind: z.literal('run_flow'), config: RunFlowConfig }).strict(),
  z.object({ ...createBase, kind: z.literal('recheck_sources'), config: RecheckSourcesConfig }).strict(),
  z.object({ ...createBase, kind: z.literal('notify'), config: NotifyConfig }).strict(),
  z.object({ ...createBase, kind: z.literal('webhook'), config: WebhookConfig }).strict(),
  z.object({ ...createBase, kind: z.literal('append_note'), config: AppendNoteConfig }).strict(),
  z.object({ ...createBase, kind: z.literal('export'), config: ExportConfig }).strict(),
]);
export type CreateAutomationRequest = z.input<typeof CreateAutomationRequest>;

/**
 * PATCH /automations/:id. A built-in job takes enabled, cron and config (its
 * options only, merged into what it has). Your own also take a title, and
 * their config is replaced whole and checked against their kind.
 */
export const UpdateAutomationRequest = z
  .object({
    enabled: z.boolean().optional(),
    title: AutomationTitle.optional(),
    cron: AutomationCron.optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    /** SC3b: as on create. */
    safety: AutomationSafety.optional(),
  })
  .strict();
export type UpdateAutomationRequest = z.infer<typeof UpdateAutomationRequest>;

/* ---- Apps connected over MCP ----------------------------------------------- */

export const McpClientView = z.object({
  id: z.string(),
  name: z.string(),
  created_at: z.string(),
  last_used_at: z.string().nullable(),
  /** The tools this app holds a grant for. */
  tools: z.array(z.string()),
});
export type McpClientView = z.infer<typeof McpClientView>;

export const CreateMcpClientRequest = z
  .object({
    name: z.string().trim().min(1).max(80),
    tools: z.array(z.string()).min(1),
  })
  .strict();
export type CreateMcpClientRequest = z.infer<typeof CreateMcpClientRequest>;

/* ---- Licence ---------------------------------------------------------------- */

export const ActivateLicenseRequest = z
  .object({
    /** A claim key (NVX-XXXX-XXXX-XXXX), or a signed token pasted from nvx.sh. */
    key: z.string().trim().min(1).max(4000),
    /** Move the licence here from the computer that holds its seat. */
    transfer: z.boolean().optional(),
  })
  .strict();
export type ActivateLicenseRequest = z.infer<typeof ActivateLicenseRequest>;
