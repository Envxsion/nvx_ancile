/**
 * ------------------------------------------------------------------
 *  Title    |  The intelligence bus: envelope and topic registry
 *  Ref      |  DESIGN.md §2 and §4.1 · docs/events.md · IB1 (parts a to c)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One way for every part of NVX Ancile to say that
 *           |  something changed: a single envelope, four kinds of
 *           |  message and a registry that declares every topic once.
 *           |  A topic that is not declared here cannot be published
 *           |  or subscribed to.
 *  How      |  A message is an envelope (id, seq, kind, topic, version,
 *           |  trace, principal, scope, privacy, trust, key, payload).
 *           |  The registry says, per topic: the payload schema of each
 *           |  version with an upcaster to the next, how bursts merge,
 *           |  which fields hold words a person wrote, who may publish
 *           |  and who may subscribe. Today's GlobalEvent kinds are
 *           |  topics of the same name; `{ type, seq, at }` is their
 *           |  version 0 and reads through an upcaster.
 *  Note     |  The bus is the nervous system, not the memory: a payload
 *           |  carries ids, numbers, enums and short labels, never
 *           |  content, and never more than BUS_MAX_BYTES. Privacy is
 *           |  stamped by the bus from the scope; a publisher cannot
 *           |  lower it. Commands and queries are declared by later
 *           |  parts; IB1a registers events, and UR2 adds the Cockpit's
 *           |  own UI signals (SIGNAL_TOPICS, never sent to Core).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { TaskStateChanged } from './agent-state';
import { OUTBOX_TOPICS } from './bus-outbox';
import { CACHE_TOPICS } from './cache-topics';
import { AncileError } from './errors';
import { GlobalEvent, RunStatus } from './events';
import { FLEET_TOPICS } from './fleet-topics';
import { GUARD_TOPICS } from './guard-topics';
import { MAIL_TOPICS } from './mail-topics';
import { PLAN_TOPICS } from './plan-topics';
import { LedgerKind } from './runs';
import { SEARCH_TOPICS } from './search-topics';
import { StopAllFailure, StopCount } from './stop-all';

/** The most a payload may encode to. The envelope adds a few hundred bytes of its own. */
export const BUS_MAX_BYTES = 8 * 1024;

/* ---- the envelope ---------------------------------------------------------- */

export const BusKind = z.enum(['event', 'signal', 'command', 'query']);
export type BusKind = z.infer<typeof BusKind>;

/** A ULID: 26 characters of Crockford base32, sortable by creation time. */
export const Ulid = z.string().regex(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/, 'not a ULID');

/**
 * Who sent it. `person` is the browser session; the rest are named by what they are, so a log line
 * says who caused a message without a lookup.
 */
export type BusPrincipal =
  | 'person'
  | `agent:${string}`
  | `automation:${string}`
  | `extension:${string}@${string}`
  | 'service:core'
  | 'service:knowledge'
  | 'service:controller';
export const BusPrincipal = z
  .string()
  .regex(
    /^(person|agent:\S+|automation:\S+|extension:[^\s@]+@\S+|service:(core|knowledge|controller))$/,
    'not a principal',
  ) as unknown as z.ZodType<BusPrincipal>;

export const BusScope = z.object({
  notebook: z.string().optional(),
  project: z.string().optional(),
  thread: z.string().optional(),
});
export type BusScope = z.infer<typeof BusScope>;

/** Stamped by the bus from the scope (the notebook's private flag); never claimed by a sender. */
export const BusPrivacy = z.enum(['private', 'standard']);
export type BusPrivacy = z.infer<typeof BusPrivacy>;

/** The agent-state labels. A consumer that feeds a model wraps anything but `own` and `person` as data. */
export const BusTrust = z.enum(['own', 'person', 'tool', 'web', 'extension']);
export type BusTrust = z.infer<typeof BusTrust>;

export const BusEnvelope = z.object({
  id: Ulid,
  /** Assigned by the bus, per process; with `boot` on the stream it tells a gap from a restart. */
  seq: z.number().int().nonnegative(),
  at: z.string(),
  kind: BusKind,
  topic: z.string().min(1),
  /** The topic's payload schema version. */
  v: z.number().int().min(1),
  trace_id: z.string().nullable(),
  /** The message that caused this one. */
  cause: Ulid.nullable(),
  /** The run, turn or job it belongs to. */
  correlation: z.string().nullable(),
  principal: BusPrincipal,
  scope: BusScope,
  privacy: BusPrivacy,
  trust: BusTrust,
  /** Ordering and merging key (a run id, a source id): order is guaranteed per key, never globally. */
  key: z.string().nullable(),
  payload: z.unknown(),
  /** Set when a burst for the same key was merged into this message: how many became one. */
  merged: z.number().int().min(2).optional(),
});
export type BusEnvelope = z.infer<typeof BusEnvelope>;

/* ---- the window stream's own frames ----------------------------------------- */

/** The first frame of a window stream. `seq` is the cursor the stream continues from. */
export const WindowHello = z.object({
  control: z.literal('hello'),
  seq: z.number().int().nonnegative(),
  /** This Core process. A different boot id than the one the window knew is a restart. */
  boot: z.string(),
  stream_id: z.string(),
  topics: z.array(z.string()),
  /** The window asked to resume from a Core that has since restarted: re-run what is on screen. */
  restart: z.boolean(),
  /** Core no longer holds everything after the cursor the window asked for: re-run what is on screen. */
  gap: z.boolean(),
  hidden: z.boolean(),
  heartbeat_ms: z.number().int().positive(),
});
export type WindowHello = z.infer<typeof WindowHello>;

/** Messages this window's queue could not hold were dropped (counted): re-run what is on screen. */
export const WindowLagged = z.object({
  control: z.literal('lagged'),
  seq: z.number().int().nonnegative(),
  dropped: z.number().int().positive(),
});
export type WindowLagged = z.infer<typeof WindowLagged>;

export const WindowFrame = z.union([WindowHello, WindowLagged, BusEnvelope]);
export type WindowFrame = z.infer<typeof WindowFrame>;

/** `POST /api/v1/events/topics`: change what an open window stream carries. */
export const SetWindowTopics = z.object({
  stream_id: z.string().min(1),
  topics: z.array(z.string().min(1)).max(200),
});
export type SetWindowTopics = z.infer<typeof SetWindowTopics>;

/** `POST /api/v1/events/visibility`: the window was hidden or shown. */
export const SetWindowVisibility = z.object({ stream_id: z.string().min(1), hidden: z.boolean() });
export type SetWindowVisibility = z.infer<typeof SetWindowVisibility>;

/* ---- the registry's types -------------------------------------------------- */

export type Durability = 'durable' | 'ephemeral';
/** How a burst for one key collapses: keep the latest, keep the latest and count them, or keep all. */
export type Merge = 'latest' | 'count' | 'none';
export type Publisher = 'core' | 'knowledge' | 'controller' | 'cockpit' | `ext:${string}`;
/**
 * Who may subscribe. The person's own window always may. `open`: an extension may too;
 * `granted`: an extension needs the person's grant; `session`: only the person's window and Ancile itself.
 */
export type SubscriberAccess = 'open' | 'granted' | 'session';

export interface TopicVersion {
  v: number;
  schema: z.ZodType;
  /** Reads a payload of this version as the next version up. Absent on the current version. */
  upcast?: (payload: unknown) => unknown;
  /** Payloads at this version. The contract test reads every one through the upcasters to the current schema. */
  fixtures: readonly unknown[];
}

export interface Topic<P = unknown> {
  name: string;
  kind: BusKind;
  /** The current version, and its payload schema. */
  v: number;
  schema: z.ZodType<P>;
  /** Every version, oldest first; the last is the current one. */
  versions: readonly TopicVersion[];
  durability: Durability;
  merge: Merge;
  /** Top-level payload fields that hold words a person or a model wrote. Stripped for may-leave subscribers. */
  content: readonly string[];
  publishers: readonly Publisher[];
  subscribers: SubscriberAccess;
  /** Days an outbox keeps it (IB1b). The tables are the history. */
  retention_days: number;
  trust: BusTrust;
  /** The ordering and merging key, from the payload. (A method, so a Topic<Payload> is a Topic<unknown>.) */
  key?(payload: P): string | undefined;
  /** The notebook, project or thread the message is about, from the payload. */
  scope?(payload: P): BusScope;
}

export type TopicMap = Readonly<Record<string, Topic<unknown>>>;

/* ---- today's GlobalEvent kinds as topics ----------------------------------- */

export type GlobalKind = GlobalEvent['type'];
type LegacyOf<N extends GlobalKind> = Extract<GlobalEvent, { type: N }>;
/** A GlobalEvent kind's payload on the bus: its fields, without `type`, `seq` and `at`. */
export type GlobalPayload<N extends GlobalKind> = Omit<LegacyOf<N>, 'type' | 'seq' | 'at'>;

interface Spec<P> {
  durability: Durability;
  merge: Merge;
  content?: readonly (keyof P & string)[];
  publishers: readonly Publisher[];
  subscribers: SubscriberAccess;
  retention_days?: number;
  key?: (payload: P) => string | undefined;
  scope?: (payload: P) => BusScope;
  trust?: BusTrust;
  /** A payload at the current version. */
  fixture: P;
}

const FIXTURE_AT = '2026-10-26T09:00:00.000Z';
const RETENTION_DAYS = 7;

/**
 * One declaration per GlobalEvent kind. A kind added to events.ts without a line here does not
 * compile, so a topic cannot be forgotten.
 */
const GLOBAL_SPECS: { [N in GlobalKind]: Spec<GlobalPayload<N>> } = {
  notification: {
    durability: 'durable',
    merge: 'none',
    content: ['title', 'body'],
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => p.id,
    fixture: { id: 'ntf_1', level: 'info', title: 'Backup finished', body: 'Kept for 7 days.' },
  },
  'run.updated': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.run_id,
    scope: (p) => (p.thread_id ? { thread: p.thread_id } : {}),
    fixture: { run_id: 'run_1', status: 'running', thread_id: 'thr_1' },
  },
  'approval.requested': {
    durability: 'durable',
    merge: 'none',
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => p.approval_id,
    fixture: { approval_id: 'apr_1', run_id: 'run_1', tool: 'shell', tier: 'gated' },
  },
  'approval.resolved': {
    durability: 'durable',
    merge: 'none',
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => p.approval_id,
    fixture: { approval_id: 'apr_1' },
  },
  // Its ticks are many and its last word (ready, failed) matters to a hidden window's notification,
  // so it stays durable and merges by source. IB1b splits the ticks off as an ephemeral topic.
  'source.progress': {
    durability: 'durable',
    merge: 'latest',
    content: ['message'],
    publishers: ['knowledge'],
    subscribers: 'open',
    key: (p) => p.source_id,
    fixture: {
      source_id: 'src_1',
      status: 'embedding',
      stage: 'embed',
      done: 10,
      total: 40,
      message: 'Embedding 10 of 40',
    },
  },
  'source.version.replaced': {
    durability: 'durable',
    merge: 'none',
    publishers: ['knowledge'],
    subscribers: 'granted',
    key: (p) => p.source_id,
    fixture: { source_id: 'src_1', from_version: 1, to_version: 2, added_words: 120, removed_words: 8 },
  },
  'embed.progress': {
    durability: 'ephemeral',
    merge: 'latest',
    publishers: ['knowledge'],
    subscribers: 'open',
    key: () => 'embed',
    fixture: {
      status: 'running',
      target_model_key: 'fastembed/bge-small',
      done: 5,
      total: 50,
      percent: 10,
    },
  },
  'embed.reindex.started': {
    durability: 'durable',
    merge: 'none',
    publishers: ['knowledge'],
    subscribers: 'open',
    key: () => 'embed',
    fixture: { target_model_key: 'fastembed/bge-small', total: 50 },
  },
  'memory.proposal': {
    durability: 'durable',
    merge: 'none',
    content: ['text'],
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => p.proposal_id,
    fixture: {
      proposal_id: 'mpr_1',
      target_path: 'preferences.md',
      auto_applied: false,
      text: 'Prefers UK spelling',
    },
  },
  'memory.entry.edited': {
    durability: 'durable',
    merge: 'none',
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => p.path,
    fixture: { op: 'edit', path: 'preferences.md', key: 'spelling', commit_sha: 'a1b2c3d' },
  },
  'memory.unchanged': {
    durability: 'durable',
    merge: 'none',
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => p.message_id,
    scope: (p) => ({ thread: p.thread_id }),
    fixture: { message_id: 'msg_1', thread_id: 'thr_1', reason: 'reversal' },
  },
  'memory.note': {
    durability: 'durable',
    merge: 'none',
    content: ['title', 'body'],
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => p.message_id,
    scope: (p) => ({ thread: p.thread_id }),
    fixture: {
      message_id: 'msg_1',
      thread_id: 'thr_1',
      outcome: 'learned',
      title: 'Weekly update',
      body: 'Learned a standard.',
    },
  },
  'node.operation': {
    durability: 'durable',
    merge: 'latest',
    content: ['detail'],
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.operation_id,
    fixture: {
      operation_id: 'opn_1',
      node_id: 'nod_1',
      action: 'start',
      status: 'confirmed',
      detail: 'Running',
    },
  },
  'health.changed': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.service,
    fixture: { service: 'knowledge', status: 'ok' },
  },
  'mcp.server_changed': {
    durability: 'durable',
    merge: 'latest',
    content: ['detail'],
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.server_id,
    fixture: { server_id: 'mcp_1', name: 'GitHub', status: 'connected', tools: 4 },
  },
  'mcp.tools_changed': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.key,
    fixture: {
      key: 'host:github',
      origin: 'host',
      server: 'github',
      state: 'changed',
      added: 1,
      removed: 0,
      changed: 0,
    },
  },
  'auto.reviewer': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'open',
    key: () => 'reviewer',
    fixture: { status: 'offline', outage_id: 'out_1', reason: 'network', local_only: false },
  },
  'claude_code.changed': {
    durability: 'durable',
    merge: 'latest',
    content: ['detail'],
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => (p.thread_id ? `${p.what}:${p.thread_id}` : p.what),
    scope: (p) => (p.thread_id ? { thread: p.thread_id } : {}),
    fixture: { what: 'sessions' },
  },
  'models.changed': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.what,
    fixture: { what: 'watch', unseen: 2 },
  },
  'notebook.deleted': {
    durability: 'durable',
    merge: 'none',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.notebook_id,
    scope: (p) => ({ notebook: p.notebook_id }),
    fixture: { notebook_id: 'nbk_1' },
  },
  'trash.restored': {
    durability: 'durable',
    merge: 'none',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.id,
    fixture: { kind: 'note', id: 'not_1' },
  },
  'trash.purged': {
    durability: 'durable',
    merge: 'none',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.kind,
    fixture: { kind: 'source', count: 3 },
  },
  'history.entry.added': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => `${p.kind}:${p.object_id}`,
    fixture: { kind: 'memory', object_id: 'preferences.md', version_id: 'a1b2c3d' },
  },
  'history.purged': {
    durability: 'durable',
    merge: 'none',
    publishers: ['core'],
    subscribers: 'open',
    key: () => 'history',
    fixture: { count: 3, bytes: 4096 },
  },
  'project_folder.changed': {
    durability: 'durable',
    merge: 'latest',
    content: ['path'],
    publishers: ['core'],
    subscribers: 'granted',
    key: (p) => p.notebook_id,
    scope: (p) => ({ notebook: p.notebook_id }),
    fixture: { notebook_id: 'nbk_1', state: 'ready', path: '/home/me/project' },
  },
  'activity.changed': {
    durability: 'ephemeral',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'open',
    key: () => 'activity',
    fixture: { running: 2 },
  },
  'repo.changed': {
    durability: 'durable',
    merge: 'latest',
    content: ['branch', 'previous_branch'],
    publishers: ['core'],
    subscribers: 'granted',
    key: (p) => p.repo_id,
    fixture: { repo_id: 'repo_1', branch: 'main', ahead: 0, behind: 1, changed: 3 },
  },
  suggestion: {
    durability: 'durable',
    merge: 'none',
    content: ['message', 'title'],
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => p.ref,
    scope: (p) => (p.thread_id ? { thread: p.thread_id } : {}),
    fixture: { kind: 'branch', ref: 'msg_1', message: 'This looks like a new topic.', thread_id: 'thr_1' },
  },
  // Durable, though nothing is written: a hidden window can still claim the request and run it, as before.
  'interpreter.requested': {
    durability: 'durable',
    merge: 'none',
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => p.request_id,
    scope: (p) => (p.thread_id ? { thread: p.thread_id } : {}),
    fixture: { request_id: 'req_1', thread_id: 'thr_1', call_id: 'call_1' },
  },
  'automation.changed': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.automation_id ?? 'all',
    fixture: { automation_id: 'backup', what: 'run' },
  },
  'compute.changed': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.what,
    fixture: { what: 'nodes' },
  },
  'desktop.changed': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => p.what,
    fixture: { what: 'offer' },
  },
  'license.changed': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'session',
    key: () => 'license',
    fixture: { what: 'activated' },
  },
  'notebook.changed': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.notebook_id,
    scope: (p) => ({ notebook: p.notebook_id }),
    fixture: { notebook_id: 'nbk_1', what: 'privacy' },
  },
  'setting.changed': {
    durability: 'durable',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'session',
    key: (p) => `${p.scope}:${p.setting}`,
    fixture: {
      setting: 'look.size',
      scope: 'device',
      change_id: 'chg_1',
      author: 'you',
      what: 'changed',
    },
  },
  'health.probed': {
    durability: 'ephemeral',
    merge: 'latest',
    publishers: ['core'],
    subscribers: 'open',
    key: (p) => p.service,
    fixture: { service: 'knowledge', status: 'ok', latency_ms: 12 },
  },
};

/** Today's `{ type, seq, at, ...fields }` as the payload it carries: the fields. */
function stripEnvelope(legacy: unknown): unknown {
  if (!legacy || typeof legacy !== 'object') return legacy;
  const { type: _type, seq: _seq, at: _at, ...fields } = legacy as Record<string, unknown>;
  return fields;
}

function optionFor(name: string) {
  const option = GlobalEvent.options.find((o) => (o.shape.type as z.ZodLiteral<string>).value === name);
  if (!option) throw new Error(`events.ts has no GlobalEvent kind called ${name}`);
  return option as unknown as z.ZodObject<z.ZodRawShape>;
}

function topicFromGlobal<N extends GlobalKind>(
  name: N,
  spec: Spec<GlobalPayload<N>>,
): Topic<GlobalPayload<N>> {
  const option = optionFor(name);
  // Version 0 is the wire shape from before the bus. A service that still publishes in it (Knowledge)
  // sends no seq or at: the bus gave those out on delivery.
  const legacy = option.extend({ seq: z.number().optional(), at: z.string().optional() });
  const current = option.omit({ seq: true, at: true, type: true }) as unknown as z.ZodType<GlobalPayload<N>>;
  return {
    name,
    kind: 'event',
    v: 1,
    schema: current,
    versions: [
      {
        v: 0,
        schema: legacy,
        upcast: stripEnvelope,
        fixtures: [
          { type: name, seq: 7, at: FIXTURE_AT, ...spec.fixture },
          { type: name, ...spec.fixture },
        ],
      },
      { v: 1, schema: current, fixtures: [spec.fixture] },
    ],
    durability: spec.durability,
    merge: spec.merge,
    content: spec.content ?? [],
    publishers: spec.publishers,
    subscribers: spec.subscribers,
    retention_days: spec.retention_days ?? RETENTION_DAYS,
    trust: spec.trust ?? 'own',
    ...(spec.key && { key: spec.key }),
    ...(spec.scope && { scope: spec.scope }),
  };
}

const GLOBAL_TOPICS = Object.fromEntries(
  (Object.keys(GLOBAL_SPECS) as GlobalKind[]).map((name) => [
    name,
    topicFromGlobal(name, GLOBAL_SPECS[name] as never),
  ]),
) as unknown as { [N in GlobalKind]: Topic<GlobalPayload<N>> };

/* ---- topics that are not GlobalEvents -------------------------------------- */

export const RunStateChanged = z.object({
  /** The run's id. */
  run: z.string(),
  /** The last seq in the run's own event log (core.run_events). Read the record from there. */
  seq: z.number().int().nonnegative(),
});
export type RunStateChanged = z.infer<typeof RunStateChanged>;

const RUN_STATE: Topic<RunStateChanged> = {
  name: 'run.state.changed',
  kind: 'event',
  v: 1,
  schema: RunStateChanged,
  versions: [{ v: 1, schema: RunStateChanged, fixtures: [{ run: 'run_1', seq: 42 }] }],
  // The run's own log is the record; this only says it moved, so a burst keeps the latest.
  durability: 'durable',
  merge: 'latest',
  content: [],
  publishers: ['core'],
  subscribers: 'open',
  retention_days: RETENTION_DAYS,
  trust: 'own',
  key: (p) => p.run,
};

/**
 * RL1: a run's ledger row moved (it was queued, started, paused, or settled). Ids and words from a closed
 * list only; the row itself is read from GET /runs/:id. The board (AB1) reads this for Needs you, Working
 * and Done. Nothing here names a notebook, a model or a cost.
 */
export const RunLedgerChanged = z.object({
  run: z.string(),
  status: RunStatus,
  kind: LedgerKind,
});
export type RunLedgerChanged = z.infer<typeof RunLedgerChanged>;

const RUN_LEDGER: Topic<RunLedgerChanged> = {
  name: 'run.ledger.changed',
  kind: 'event',
  v: 1,
  schema: RunLedgerChanged,
  versions: [
    { v: 1, schema: RunLedgerChanged, fixtures: [{ run: 'run_1', status: 'running', kind: 'chat_turn' }] },
  ],
  // The ledger row is the record; this only says it moved, so a burst keeps the latest per run.
  durability: 'durable',
  merge: 'latest',
  content: [],
  publishers: ['core'],
  subscribers: 'open',
  retention_days: RETENTION_DAYS,
  trust: 'own',
  key: (p) => p.run,
};

/**
 * HO2b: a thread's task state moved (an event was written, a person edited it, a refresh landed). Ids and a
 * revision only; the state is read from GET /threads/:id/task-state. The Task tab refreshes from it, and a
 * second window learns it is out of date.
 */
const TASK_STATE: Topic<TaskStateChanged> = {
  name: 'task.state.changed',
  kind: 'event',
  v: 1,
  schema: TaskStateChanged,
  versions: [{ v: 1, schema: TaskStateChanged, fixtures: [{ thread: 'thr_1', run: 'run_1', rev: 3 }] }],
  // The state is the record; this only says it moved, so a burst keeps the latest per thread.
  durability: 'durable',
  merge: 'latest',
  content: [],
  publishers: ['core'],
  subscribers: 'session',
  retention_days: RETENTION_DAYS,
  trust: 'own',
  key: (p) => p.thread,
  scope: (p) => ({ thread: p.thread }),
};

/**
 * RL1b: Stop everything was pressed. Counts and reasons only; no run id, title or notebook. The status bar
 * and the desktop notification read it; a private notebook is never named.
 */
export const RunsStoppedAll = z.object({
  stopped: z.array(StopCount),
  failed: z.array(StopAllFailure.pick({ kind: true, reason: true })),
});
export type RunsStoppedAll = z.infer<typeof RunsStoppedAll>;

const RUNS_STOPPED_ALL: Topic<RunsStoppedAll> = {
  name: 'runs.stopped_all',
  kind: 'event',
  v: 1,
  schema: RunsStoppedAll,
  versions: [
    {
      v: 1,
      schema: RunsStoppedAll,
      fixtures: [
        {
          stopped: [{ kind: 'chat_turn', count: 2 }],
          failed: [{ kind: 'agent', reason: 'It did not answer Stop.' }],
        },
      ],
    },
  ],
  durability: 'durable',
  merge: 'none',
  content: [],
  publishers: ['core'],
  subscribers: 'open',
  retention_days: RETENTION_DAYS,
  trust: 'own',
};

/* ---- UI signals (UR2) ------------------------------------------------------- */

/**
 * A signal is a message the Cockpit's own modules send to each other inside one window, so the
 * interface can be made of what is happening: an agent working, spend rising, a private notebook in
 * view. It never goes to Core. `stamp` is the privacy stamp: a `private` signal never leaves the
 * window (not to an extension, not to any tap); a `standard` one may be shown to extensions that
 * were allowed to watch, unless it is emitted while a private notebook is in view (the emitter
 * says so and the stamp rises to private). Payloads are ids, numbers, enums and short labels:
 * never output, never words a person wrote, never a secret.
 */
export interface SignalTopic<P = unknown> extends Topic<P> {
  kind: 'signal';
  stamp: BusPrivacy;
}

function signalTopic<P>(
  name: string,
  schema: z.ZodType<P>,
  fixture: P,
  opts: { stamp?: BusPrivacy; key?: (p: P) => string | undefined } = {},
): SignalTopic<P> {
  const stamp = opts.stamp ?? 'standard';
  return {
    name,
    kind: 'signal',
    v: 1,
    schema,
    versions: [{ v: 1, schema, fixtures: [fixture] }],
    durability: 'ephemeral',
    merge: 'latest',
    content: [],
    publishers: ['cockpit'],
    subscribers: stamp === 'private' ? 'session' : 'open',
    retention_days: 0,
    trust: 'own',
    stamp,
    ...(opts.key && { key: opts.key }),
  };
}

export const SignalRunUpdated = z.object({
  run: z.string(),
  status: RunStatus,
  /** The step the run is on, when it says. */
  step: z.number().int().nonnegative().optional(),
});
export const SignalAgentsWorking = z.object({ count: z.number().int().nonnegative() });
export const SignalApprovalRequested = z.object({ approval: z.string(), run: z.string().optional() });
export const SignalApprovalAnswered = z.object({
  approval: z.string(),
  decision: z.enum(['allowed', 'denied', 'resolved']),
});
/** Today's spend against the limits, in whole cents. A limit that is not set is null. */
export const SignalSpend = z.object({
  spent_cents: z.number().int().nonnegative(),
  soft_limit_cents: z.number().int().nonnegative().nullable(),
  hard_limit_cents: z.number().int().nonnegative().nullable(),
});
export const SignalPrivacy = z.object({ private: z.boolean() });
export const SignalCacheHit = z.object({
  run: z.string().optional(),
  tokens: z.number().int().nonnegative(),
});
export const SignalMemoryProposed = z.object({ proposal: z.string() });
export const SignalFactcheckStarted = z.object({ check: z.string() });
export const SignalFactcheckVerdict = z.object({
  check: z.string(),
  verdict: z.enum(['holds', 'partly_holds', 'does_not_hold', 'cannot_tell', 'failed']),
});
/** WS2 emits these; the terminal is not built yet. Ids, exit code and duration only: never output, never the command. */
export const SignalTerminalStarted = z.object({ tab: z.string(), command: z.string() });
export const SignalTerminalEnded = z.object({
  tab: z.string(),
  command: z.string(),
  exit_code: z.number().int(),
  duration_ms: z.number().int().nonnegative(),
});
/**
 * EH1b: what the program in a terminal tab says about itself (OSC 7501). Ids and an enum only: never its words.
 * `none` means it cleared its state or ended. Untrusted: it changes what is shown, never what is allowed.
 */
export const SignalTerminalAgentState = z.object({
  tab: z.string(),
  state: z.enum(['none', 'idle', 'working', 'done', 'blocked', 'error']),
});

/** Every UI signal there is. A signal that is not in here cannot be emitted by an Ancile module. */
export const SIGNAL_TOPICS = {
  'run.updated': signalTopic(
    'run.updated',
    SignalRunUpdated,
    { run: 'run_1', status: 'running', step: 2 },
    { key: (p) => p.run },
  ),
  'agents.working': signalTopic('agents.working', SignalAgentsWorking, { count: 3 }),
  'approval.requested': signalTopic('approval.requested', SignalApprovalRequested, { approval: 'apr_1' }),
  'approval.answered': signalTopic('approval.answered', SignalApprovalAnswered, {
    approval: 'apr_1',
    decision: 'allowed',
  }),
  spend: signalTopic('spend', SignalSpend, {
    spent_cents: 120,
    soft_limit_cents: 500,
    hard_limit_cents: null,
  }),
  privacy: signalTopic('privacy', SignalPrivacy, { private: true }, { stamp: 'private' }),
  'cache.hit': signalTopic('cache.hit', SignalCacheHit, { tokens: 1800 }),
  'memory.proposed': signalTopic('memory.proposed', SignalMemoryProposed, { proposal: 'mpr_1' }),
  'factcheck.started': signalTopic('factcheck.started', SignalFactcheckStarted, { check: 'chk_1' }),
  'factcheck.verdict': signalTopic('factcheck.verdict', SignalFactcheckVerdict, {
    check: 'chk_1',
    verdict: 'holds',
  }),
  'terminal.command.started': signalTopic('terminal.command.started', SignalTerminalStarted, {
    tab: 'tab_1',
    command: 'cmd_1',
  }),
  'terminal.command.ended': signalTopic('terminal.command.ended', SignalTerminalEnded, {
    tab: 'tab_1',
    command: 'cmd_1',
    exit_code: 1,
    duration_ms: 800,
  }),
  'terminal.agent.state': signalTopic(
    'terminal.agent.state',
    SignalTerminalAgentState,
    { tab: 'tab_1', state: 'blocked' },
    { key: (p) => p.tab },
  ),
} as const;
export type SignalName = keyof typeof SIGNAL_TOPICS;
export type SignalPayload<N extends SignalName> = z.infer<(typeof SIGNAL_TOPICS)[N]['schema']>;
export const isSignal = (name: string): name is SignalName => Object.hasOwn(SIGNAL_TOPICS, name);

/** Every topic there is. Nothing is published or subscribed to that is not in here. */
export const TOPICS = {
  ...GLOBAL_TOPICS,
  'run.state.changed': RUN_STATE,
  'run.ledger.changed': RUN_LEDGER,
  'runs.stopped_all': RUNS_STOPPED_ALL,
  'task.state.changed': TASK_STATE,
  // WB2a: the search layer's engine health and reliability counts (search-topics.ts).
  ...SEARCH_TOPICS,
  // IB1b: what crosses between Core and Knowledge by the outbox (bus-outbox.ts).
  ...OUTBOX_TOPICS,
  // PV2a: a plan's allowance moved, or its engine signed out (plan-topics.ts).
  ...PLAN_TOPICS,
  // C2: a level on this computer moved (guard-topics.ts).
  ...GUARD_TOPICS,
  // CA6a: the start of a request was not the bytes the last one sent (cache-topics.ts).
  ...CACHE_TOPICS,
  // AB1b: an engine session is open and waiting for the person, or closed (fleet-topics.ts).
  ...FLEET_TOPICS,
  // AM1: a message between threads was written, or was delivered or came back (mail-topics.ts).
  ...MAIL_TOPICS,
} as const;
export type TopicName = keyof typeof TOPICS;
export type PayloadOf<N extends TopicName> = z.infer<(typeof TOPICS)[N]['schema']>;
/** The topics that are GlobalEvent kinds (the ones with a flat, `{ type, ...fields }` form). */
export const GLOBAL_KINDS = Object.keys(GLOBAL_SPECS) as GlobalKind[];

/* ---- reading and checking -------------------------------------------------- */

const undeclared = (name: string) =>
  new AncileError({
    code: 'bus.topic_undeclared',
    title: `There is no bus topic called ${name}`,
    hint: 'Declare the topic in packages/contracts/src/bus.ts before publishing or subscribing to it.',
    status: 400,
    errorClass: 'bug',
    context: { topic: name },
  });

/** The topic called `name`, or an AncileError: undeclared topics are refused. */
export function topicOf(name: string, registry: TopicMap = TOPICS): Topic<unknown> {
  const found = Object.hasOwn(registry, name) ? registry[name] : undefined;
  if (!found) throw undeclared(name);
  return found;
}

export function isTopic(name: string, registry: TopicMap = TOPICS): boolean {
  return Object.hasOwn(registry, name);
}

/** The UTF-8 size of a value as JSON. */
export function encodedSize(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value) ?? '').length;
}

/** A payload over BUS_MAX_BYTES is a bug in the publisher: it sent content, not ids. */
export function assertPayloadSize(topic: string, payload: unknown): void {
  const bytes = encodedSize(payload);
  if (bytes > BUS_MAX_BYTES)
    throw new AncileError({
      code: 'bus.too_large',
      title: `A ${topic} message was too large to send`,
      hint: `Send ids, numbers and short labels, and let the reader ask for the content. The limit is ${BUS_MAX_BYTES / 1024} KB.`,
      status: 500,
      errorClass: 'bug',
      context: { topic, bytes, limit: BUS_MAX_BYTES },
    });
}

/**
 * A payload written at version `v`, read as the topic's current version: through each upcaster in
 * turn, then checked against the current schema. An unknown version or an invalid payload is an
 * AncileError.
 */
export function readPayload(topic: Topic<unknown>, v: number, payload: unknown): unknown {
  const at = topic.versions.findIndex((x) => x.v === v);
  if (at < 0)
    throw new AncileError({
      code: 'bus.version_unknown',
      title: `${topic.name} has no version ${v}`,
      hint: `This copy of NVX Ancile reads versions ${topic.versions.map((x) => x.v).join(', ')}. Update the service that sent it.`,
      status: 400,
      errorClass: 'permanent',
      context: { topic: topic.name, v },
    });
  let value = payload;
  for (const step of topic.versions.slice(at, -1)) value = step.upcast ? step.upcast(value) : value;
  const parsed = topic.schema.safeParse(value);
  if (!parsed.success)
    throw new AncileError({
      code: 'bus.payload_invalid',
      title: `A ${topic.name} message did not match its schema`,
      hint: 'Check what was sent against the topic in packages/contracts/src/bus.ts.',
      status: 500,
      errorClass: 'bug',
      detail: parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`)
        .join('; '),
      context: { topic: topic.name, v },
    });
  return parsed.data;
}

/**
 * Something a service published in today's flat shape (`{ type, ...fields }`, with or without
 * seq and at), read as a payload of the topic called `type`. Null when it is not a declared kind.
 */
export function readFlat(raw: unknown): { topic: GlobalKind; payload: unknown } | null {
  if (!raw || typeof raw !== 'object') return null;
  const type = (raw as { type?: unknown }).type;
  if (typeof type !== 'string' || !Object.hasOwn(GLOBAL_TOPICS, type)) return null;
  const topic = topicOf(type);
  return { topic: type as GlobalKind, payload: readPayload(topic, 0, raw) };
}

/** The GlobalEvent a bus message of a GlobalEvent topic stands for: `{ ...payload, type, seq, at }`. */
export function toFlat(envelope: Pick<BusEnvelope, 'topic' | 'seq' | 'at' | 'payload'>): GlobalEvent | null {
  if (!Object.hasOwn(GLOBAL_TOPICS, envelope.topic)) return null;
  return {
    ...(envelope.payload as Record<string, unknown>),
    type: envelope.topic,
    seq: envelope.seq,
    at: envelope.at,
  } as GlobalEvent;
}

/* ---- who gets what ---------------------------------------------------------- */

/** Where a subscriber's data can go. `may_leave` is anything that can send it off the machine. */
export type Reach = 'this_machine' | 'may_leave';
/** Who is subscribing: the person's window, one of Ancile's own services, or an extension with or without a grant. */
export type SubscriberKind = 'session' | 'service' | 'extension' | 'extension_granted';

export function canSubscribe(topic: Pick<Topic, 'subscribers'>, who: SubscriberKind): boolean {
  if (who === 'session' || who === 'service') return true;
  if (topic.subscribers === 'open') return true;
  return topic.subscribers === 'granted' && who === 'extension_granted';
}

/** A topic name or a `prefix.*` pattern matches a topic name. */
export function topicMatches(pattern: string, name: string): boolean {
  return (
    pattern === '*' || pattern === name || (pattern.endsWith('.*') && name.startsWith(pattern.slice(0, -1)))
  );
}

/** The declared topics a list of names and patterns stands for. A name that matches nothing is refused. */
export function expandTopics(patterns: readonly string[], registry: TopicMap = TOPICS): string[] {
  const names = Object.keys(registry);
  const out = new Set<string>();
  for (const pattern of patterns) {
    const hits = names.filter((n) => topicMatches(pattern, n));
    if (!hits.length) throw undeclared(pattern);
    for (const hit of hits) out.add(hit);
  }
  return [...out];
}

/**
 * The payload for a subscriber that may not see content: the fields the topic declares as words
 * are removed (not blanked, so nothing reads an empty string as the person's own text).
 */
export function stripContent<P>(topic: Pick<Topic<P>, 'content'>, payload: P): P {
  if (!topic.content.length || !payload || typeof payload !== 'object') return payload;
  const copy = { ...(payload as Record<string, unknown>) };
  for (const field of topic.content) delete copy[field];
  return copy as P;
}
