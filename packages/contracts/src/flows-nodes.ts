/**
 * ------------------------------------------------------------------
 *  Title    |  Flow nodes added by FW3
 *  Ref      |  DESIGN.md §16 · ROADMAP.md FW3 · spec FW34
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The parameters of the fifteen node kinds FW3 adds, how
 *           |  long each node may run, and which permission gate each
 *           |  one goes through.
 *  How      |  flows.ts puts these into the closed FlowNode union. A
 *           |  node that acts in the world never does it itself: it
 *           |  calls a tool, so permissions/decide sees the real
 *           |  arguments at run time. `NODE_GATE` says which tool and
 *           |  whether the node leaves the machine (a private notebook's
 *           |  flow refuses those).
 *  Note     |  Pure data: no imports from flows.ts, so flows.ts can
 *           |  import this file.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { NOTE_NODE_TIMEOUTS } from './flows-notes';

/** A name a flow uses for a variable or an extracted field. */
export const FlowName = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/);

export const HttpParams = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']).default('GET'),
  /** http or https; {{input}} and {{node_id}} placeholders. */
  url: z.string().max(2000).default(''),
  /** Header values may use placeholders. Credentials belong in Settings, never here. */
  headers: z.record(z.string().max(100), z.string().max(2000)).default({}),
  body: z.string().max(100_000).default(''),
  /** The reply is cut at this many bytes. */
  max_bytes: z.number().int().min(1_000).max(2_000_000).default(200_000),
});

export const WebhookParams = z.object({
  /** What is expected, shown on the node. */
  expects: z.enum(['json', 'text']).default('json'),
  note: z.string().max(200).default(''),
});

export const CodeParams = z.object({
  language: z.literal('python').default('python'),
  /** The text reaching the node is available as the string INPUT; print() what should go on. */
  source: z.string().max(50_000).default(''),
});

export const ExtractField = z.object({
  name: FlowName,
  type: z.enum(['string', 'number', 'boolean', 'list', 'date']).default('string'),
  description: z.string().max(200).default(''),
  required: z.boolean().default(true),
});
export type ExtractField = z.infer<typeof ExtractField>;

export const ExtractParams = z.object({
  model: z.string().min(1),
  fields: z.array(ExtractField).min(1).max(30),
  instructions: z.string().max(10_000).default(''),
  /** One cheap second try when the reply does not fit the schema. */
  repair: z.boolean().default(true),
});

export const ClassifierParams = z.object({
  model: z.string().min(1),
  instructions: z.string().max(10_000).default(''),
  labels: z
    .array(z.object({ label: z.string().min(1).max(60), when: z.string().max(2000).default('') }))
    .min(2)
    .max(20),
  default_label: z.string().optional(),
  min_confidence: z.number().min(0).max(1).default(0.5),
});

export const ForeachParams = z.object({
  split: z.enum(['lines', 'blank_lines', 'json']).default('lines'),
  /** Never more than this many items run; the rest are listed as left out. */
  max_items: z.number().int().min(1).max(100).default(10),
  join_with: z.string().max(100).default('\n\n'),
});

export const MemoryWriteParams = z.object({
  text: z.string().max(2000).default('{{input}}'),
  scope: z.enum(['user', 'notebook', 'everywhere']).default('notebook'),
  why: z.string().max(300).default(''),
});

export const ImageParams = z.object({
  prompt: z.string().max(4000).default('{{input}}'),
  size: z.enum(['1024x1024', '1024x1536', '1536x1024', '512x512']).default('1024x1024'),
  provider: z.string().max(60).optional(),
});

export const ClaudeCodeParams = z.object({
  /** A Claude Code model (its plan covers the cost). */
  model: z.string().min(1),
  task: z.string().max(20_000).default(''),
});

export const WaitParams = z.object({ seconds: z.number().int().min(1).max(300).default(5) });

export const VariablesParams = z.object({
  values: z
    .array(z.object({ name: FlowName, value: z.string().max(4000).default('') }))
    .min(1)
    .max(30),
});

export const TranslateParams = z.object({
  model: z.string().min(1),
  to: z.string().min(2).max(40).default('English'),
  from: z.string().max(40).optional(),
  keep_formatting: z.boolean().default(true),
  glossary: z.string().max(2000).default(''),
});

/** `secret` (GH1b): keys, tokens and passwords, by the one detector Core logs and asks with (obs/redact.ts). */
export const REDACT_KINDS = ['secret', 'email', 'phone', 'card', 'iban', 'ip', 'national_id', 'url'] as const;
export const RedactKind = z.enum(REDACT_KINDS);
export type RedactKind = z.infer<typeof RedactKind>;

export const RedactParams = z.object({
  kinds: z.array(RedactKind).min(1).default(['secret', 'email', 'phone', 'card', 'iban', 'national_id']),
  /** `label` writes [EMAIL]; `block` writes a row of blocks. */
  mask: z.enum(['label', 'block']).default('label'),
});

export const CostGuardParams = z.object({
  /** The run stops, or takes the 'over' route, before spending past this. */
  limit_usd: z.number().min(0).max(1000).default(0.5),
});

export const NotifyParams = z.object({
  title: z.string().max(120).default('A flow finished'),
  body: z.string().max(1000).default('{{input}}'),
  level: z.enum(['info', 'success', 'warn', 'error']).default('info'),
});

/** The fifteen kinds, in the order the palette lists them. */
export const FW3_KINDS = [
  'http',
  'webhook',
  'code',
  'extract',
  'classifier',
  'foreach',
  'memory_write',
  'image',
  'claude_code',
  'wait',
  'variables',
  'translate',
  'redact',
  'cost_guard',
  'notify',
] as const;
export type Fw3Kind = (typeof FW3_KINDS)[number];

/* ---- Timeouts ---------------------------------------------------------------------- */

/** Seconds a node may run. `default` applies when the node sets none; `cap` is the most it may set. */
export const NODE_TIMEOUTS: Record<string, { default: number; cap: number }> = {
  input: { default: 5, cap: 60 },
  output: { default: 10, cap: 60 },
  model: { default: 900, cap: 3600 },
  router: { default: 60, cap: 600 },
  rule: { default: 5, cap: 60 },
  manager: { default: 1800, cap: 3600 },
  parallel: { default: 5, cap: 60 },
  join: { default: 120, cap: 900 },
  context: { default: 5, cap: 60 },
  tool: { default: 300, cap: 900 },
  template: { default: 5, cap: 60 },
  human: { default: 3600, cap: 3600 },
  retrieve: { default: 60, cap: 300 },
  factcheck: { default: 180, cap: 900 },
  loop: { default: 1800, cap: 3600 },
  subflow: { default: 1800, cap: 3600 },
  http: { default: 30, cap: 120 },
  webhook: { default: 5, cap: 60 },
  code: { default: 60, cap: 300 },
  extract: { default: 60, cap: 300 },
  classifier: { default: 60, cap: 300 },
  foreach: { default: 600, cap: 3600 },
  memory_write: { default: 30, cap: 120 },
  image: { default: 120, cap: 600 },
  claude_code: { default: 900, cap: 3600 },
  wait: { default: 310, cap: 330 },
  variables: { default: 5, cap: 60 },
  translate: { default: 120, cap: 600 },
  redact: { default: 5, cap: 60 },
  cost_guard: { default: 5, cap: 60 },
  notify: { default: 15, cap: 60 },
  // NK2b: the note nodes (flows-notes.ts).
  ...NOTE_NODE_TIMEOUTS,
};

/** The seconds a node of this kind may run when it sets `timeout_s` (or not). */
export function nodeTimeoutS(kind: string, set?: number): number {
  const t = NODE_TIMEOUTS[kind] ?? { default: 120, cap: 900 };
  return Math.min(set ?? t.default, t.cap);
}

/* ---- Gates ------------------------------------------------------------------------- */

/**
 * How each new node meets the permission gate.
 * - `tool`: the node calls this tool, so permissions/decide sees its real arguments at run time.
 * - `model`: the node only calls a model through the gateway (privacy and scope already apply).
 * - `local`: it works on text it was given and touches nothing outside the run.
 * `leaves` means something goes off this machine: a private notebook's flow refuses the node.
 */
export interface NodeGate {
  how: 'tool' | 'model' | 'local';
  tool?: string;
  leaves: boolean;
}

export const NODE_GATE: Record<Fw3Kind, NodeGate> = {
  http: { how: 'tool', tool: 'http_request', leaves: true },
  webhook: { how: 'local', leaves: false },
  code: { how: 'tool', tool: 'python_run', leaves: false },
  extract: { how: 'model', leaves: false },
  classifier: { how: 'model', leaves: false },
  foreach: { how: 'local', leaves: false },
  memory_write: { how: 'tool', tool: 'memory_propose', leaves: false },
  image: { how: 'tool', tool: 'image_generate', leaves: false },
  claude_code: { how: 'model', leaves: true },
  wait: { how: 'local', leaves: false },
  variables: { how: 'local', leaves: false },
  translate: { how: 'model', leaves: false },
  redact: { how: 'local', leaves: false },
  cost_guard: { how: 'local', leaves: false },
  notify: { how: 'tool', tool: 'notify_send', leaves: true },
};

/** Tools that reach off this machine: a Tool node naming one is refused in a private notebook's flow. */
export const OUTWARD_TOOLS = [
  'http_request',
  'notify_send',
  'web_search',
  'read_page',
  'git_push',
  'git_push_force_with_lease',
  'git_fetch',
  'git_pull',
  'gh_pr_create',
  'gh_pr_merge',
  'gh_run_rerun',
  'gh_workflow_dispatch',
] as const;

/** What the flow tools added by FW3 are called. */
export const FLOW_TOOL_NAMES = [
  'http_request',
  'notify_send',
  'memory_propose',
  'memory_search',
  'notebook_search',
  'sql_query',
] as const;
