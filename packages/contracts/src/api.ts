/**
 * Request and response bodies for the Cockpit ↔ Core API (DESIGN.md §4.1).
 * Only the shapes with real structure are here; trivial CRUD bodies are
 * defined beside their routes and re-exported as they stabilise.
 * TODO(phase-2..5): grow with each route; every route gets a contract test.
 */
import { z } from 'zod';
import { AutonomyResolution, NeverGeneralise, SimilarOffer } from './autonomy';
import { ModelBilling } from './billing';
import { ClaudeCodeBinding, QUEUE_LIMIT, QueuedTurn } from './claudecode';
import { ModelHue, ModelTier, OffPeakPrice, SendsPrompts, TierSource } from './config';
import { AnthropicWorkspaceId, ProviderRegionId } from './credentials';
import { AcpSessionBinding, AncileInstructions } from './engines';
import { RunStatus } from './events';
import { PriceOrigin } from './gateways';
import { Message, Part } from './messages';
import { DecisionScope } from './permissions';
import { RunAttention } from './reliability';
import { NeedToKnowInfo } from './safety';

export const API_VERSION = 'v1';

export const SendMessageRequest = z
  .object({
    parent_id: z.string().nullable(),
    parts: z.array(Part).min(1),
    /**
     * A model chosen for this message (@model, "just the next message"): it
     * answers instead of any flow. Otherwise the thread's model, then
     * default_model, then the task class, and only when no flow answers.
     */
    model: z.string().optional(),
    /** Your default for plain chat; never overrides a flow or the thread's model. */
    default_model: z.string().optional(),
    /** Flows: answer this one message through this flow (`@flow` in the composer). */
    flow_id: z.string().optional(),
    task_class: z.string().default('chat.default'),
    /** @-mentions resolved by the composer */
    mentions: z
      .array(
        z.object({
          kind: z.enum(['source', 'notebook', 'thread', 'model', 'memory', 'repo']),
          id: z.string(),
        }),
      )
      .default([]),
    client_message_id: z.string().optional(), // for optimistic reconciliation
  })
  .strict();

export const SendMessageResponse = z.object({
  run_id: z.string(),
  user_message_id: z.string(),
  assistant_message_id: z.string(),
  stream_url: z.string(),
});

export const Run = z.object({
  id: z.string(),
  kind: z.enum([
    'chat_turn',
    'agent',
    'research',
    'factcheck',
    'automation',
    'diagnostic',
    'flow_try',
    'claude_code',
  ]),
  status: RunStatus,
  thread_id: z.string().nullable(),
  message_id: z.string().nullable(),
  step_cursor: z.number().int(),
  trace_id: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

// The branch tree, compare and merge shapes live in branching.ts.

export const ApprovalDecision = z.object({
  decision: z.enum(['approve', 'deny']),
  scope: DecisionScope,
  pattern: z.string().optional(),
  ttl_seconds: z.number().int().positive().optional(),
  reason: z.string().optional(),
});

export const ContextBudget = z.object({
  model_id: z.string(),
  window: z.number().int(),
  used: z.object({
    system: z.number().int(),
    memory: z.number().int(),
    retrieval: z.number().int(),
    history: z.number().int(),
    reserve_output: z.number().int(),
  }),
  ratio: z.number(),
  level: z.enum(['ok', 'warn', 'critical']),
});

// Explain moved to factcheck.ts (Phase 4), with the shape the route returns.

export const Page = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ items: z.array(item), next_cursor: z.string().nullable() });

/* ---- Threads (Phase 2) --------------------------------------------------- */

/**
 * How hard a reasoning model thinks (EN1). A request parameter, never part of the
 * prompt, so changing it leaves the cached start of the request alone (CA2).
 */
export const Effort = z.enum(['low', 'medium', 'high']);
export type Effort = z.infer<typeof Effort>;

export const ThreadSettings = z
  .object({
    /** The model this thread asks first; null means the task class decides. */
    model: z.string().nullable().default(null),
    /** Flows: this thread's own flow (overrides its notebook's and the workspace default). */
    flow_id: z.string().nullable().default(null),
    /** Flows: node parameter overrides for this thread only, by node id. */
    flow_overrides: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    /**
     * The flow those overrides were made for. They apply to that flow only, so
     * moving the thread or changing its notebook's flow never lands them on
     * another flow's node of the same name.
     */
    flow_overrides_flow: z.string().nullable().optional(),
    /** The lab's engine session for this thread, reused by every "Run in lab". */
    lab_session: z.string().optional(),
    /** LB46: Plan (every edit and command asks) or Build (the notebook's usual preset). Absent: Build. */
    lab_mode: z.enum(['plan', 'build']).optional(),
    /** The Claude Code session this thread continues (docs/claude-code.md). */
    claude_code: ClaudeCodeBinding.optional(),
    /** EH1b: the engine session (ACP) this thread last used, for `session/load` when the engine can. */
    acp_session: AcpSessionBinding.optional(),
    /** RP2a: every run in this thread works in its own git worktree, even when the project folder is free. */
    parallel_run: z.boolean().optional(),
    /** Messages waiting to go into a coding CLI's session, oldest first (CC6). */
    turn_queue: z.array(QueuedTurn).max(QUEUE_LIMIT).optional(),
    /** NVX Ancile's instructions and persona for this thread, which every engine follows (docs/engines.md). */
    ancile: AncileInstructions.optional(),
    /**
     * Extended thinking is on for this thread. Turning it on or off starts a new
     * prompt epoch (docs/prompt-caching.md). The Cockpit's Thinking toggle sets it.
     */
    thinking: z.boolean().optional(),
    /**
     * Reasoning effort for this thread's own models (EN1). Absent: the model's default.
     * Not an epoch reason: it is sent as a request parameter, so the cached prefix holds.
     */
    effort: Effort.nullable().optional(),
    /** W3: the persona chosen for this thread; its words, model and tool preset were copied on when it was chosen. */
    persona_id: z.string().nullable().optional(),
    /**
     * AM1: "May be woken by messages". A message from another thread starts a turn here when it arrives, but only
     * while this thread's autonomy is Auto. Absent or false: a message waits for the next turn (the default).
     */
    mail_wake: z.boolean().optional(),
  })
  .partial();

export const Thread = z.object({
  id: z.string(),
  title: z.string(),
  notebook_id: z.string().nullable(),
  active_head_id: z.string().nullable(),
  settings: ThreadSettings,
  /** Pinned threads sit at the top of the rail, in pin order. */
  pinned_at: z.string().nullable().default(null),
  archived_at: z.string().nullable().default(null),
  /** W2: your tags on the thread (contracts/tags.ts). Absent from an older Core: none. */
  tags: z.array(z.string()).optional(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Thread = z.infer<typeof Thread>;

export const ThreadSummary = Thread.extend({
  /** Number of leaf messages: 1 means a straight line, more means branches. */
  branches: z.number().int(),
  /** A run is streaming or waiting in this thread right now. */
  live: z.boolean(),
  /** The run is waiting on you (an approval): the rail shows "Needs you". */
  waiting: z.boolean().default(false),
  /** An answer arrived since you last opened the thread. */
  unread: z.boolean().default(false),
});
export type ThreadSummary = z.infer<typeof ThreadSummary>;

export const CreateThreadRequest = z
  .object({
    title: z.string().min(1).max(200).optional(),
    notebook_id: z.string().nullable().optional(),
    model: z.string().nullable().optional(),
  })
  .strict();

export const PatchThreadRequest = z
  .object({
    title: z.string().min(1).max(200).optional(),
    model: z.string().nullable().optional(),
    active_head_id: z.string().optional(),
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
    /** Move the thread into a notebook, or out of one with null. */
    notebook_id: z.string().nullable().optional(),
    /** Flows: this thread's flow; 'off' answers without one; null follows the notebook. */
    flow_id: z.string().nullable().optional(),
    /** Flows: node parameter overrides for this thread only, by node id. */
    flow_overrides: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    /** The flow the overrides are for (required with flow_overrides to take effect). */
    flow_overrides_flow: z.string().nullable().optional(),
    /** Claude Code threads: load only the project's own Claude Code settings (ClaudeCodeBinding.lean). */
    claude_code_lean: z.boolean().optional(),
    /** Extended thinking on or off; a change starts a new prompt epoch (docs/prompt-caching.md). */
    thinking: z.boolean().optional(),
    /** Reasoning effort for this thread (EN1); null goes back to the model's default. */
    effort: Effort.nullable().optional(),
    /** AM1: let a message from another thread wake this one (only while its autonomy is Auto). */
    mail_wake: z.boolean().optional(),
  })
  .strict();

/** GET /threads query: ?q= searches titles and message text; ?archived=1 lists the archive. */
export const ThreadListQuery = z.object({
  q: z.string().max(400).optional(),
  notebook_id: z.string().optional(),
  archived: z.enum(['0', '1']).optional(),
  /** W2: only threads carrying this tag (any case). */
  tag: z.string().min(1).max(80).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

/** A search hit inside a thread's messages. */
export const ThreadSearchHit = z.object({
  thread_id: z.string(),
  message_id: z.string(),
  title: z.string(),
  /** The matching passage with the match wrapped in «…». */
  snippet: z.string(),
  updated_at: z.string(),
  /** TS1: whose words matched, so the list can say "you asked" or "answered" and filter. */
  role: z.enum(['user', 'assistant']).optional(),
  /** TS1: the model that wrote an answer hit, when one did. */
  model_id: z.string().nullable().optional(),
  notebook_id: z.string().nullable().optional(),
});
export type ThreadSearchHit = z.infer<typeof ThreadSearchHit>;

/** One branch of a thread, root to head, ready to render. */
export const ThreadPath = z.object({
  thread: Thread,
  head_id: z.string().nullable(),
  messages: z.array(Message),
  /** A run still producing the last message, to attach its stream. */
  active_run: z.object({ id: z.string(), message_id: z.string().nullable(), status: RunStatus }).nullable(),
  /** RL7, RL8: a run in this thread that is stalled, or was interrupted and waits for a decision. Absent when none. */
  attention: RunAttention.nullable().optional(),
  /**
   * Paging (asked with ?limit=): how many messages the whole path has, where
   * in it `messages` starts (0 is the root), and whether earlier ones remain.
   * Without a limit the whole path comes back and these say so.
   */
  total: z.number().int().nonnegative().optional(),
  start: z.number().int().nonnegative().optional(),
  has_more: z.boolean().optional(),
});
export type ThreadPath = z.infer<typeof ThreadPath>;

/**
 * EX3: every live message of a thread, all branches, for a full-tree export. Capped (a very
 * long thread is cut at its newest messages and says so) so one request stays a sensible size.
 */
export const ThreadExport = z.object({
  thread: Thread,
  exported_at: z.string(),
  messages: z.array(Message),
  total: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export type ThreadExport = z.infer<typeof ThreadExport>;

/** GET /threads/:id/path. `limit` pages from the head end; `before` and `include` are message ids on the path. */
export const ThreadPathQuery = z.object({
  head: z.string().optional(),
  exact: z.enum(['0', '1']).optional(),
  /** Messages to return, newest end first (1 to 500). Without it, the whole path. */
  limit: z.coerce.number().int().min(1).max(500).optional(),
  /** The page that ends just before this message (load earlier). */
  before: z.string().optional(),
  /** Start early enough to contain this message (jump to an old message). */
  include: z.string().optional(),
});
export type ThreadPathQuery = z.infer<typeof ThreadPathQuery>;

export const RegenerateRequest = z
  .object({
    model: z.string().optional(),
    /** Flows: 'same' replays the recorded route, 'again' lets the flow decide afresh (default). */
    route: z.enum(['same', 'again']).optional(),
  })
  .strict();
export const EditMessageRequest = z
  .object({ parts: z.array(Part).min(1), model: z.string().optional() })
  .strict();

/* ---- Models (Phase 2) ---------------------------------------------------- */

/**
 * not_pulled: an Ollama model Ollama does not have yet (pull it in Settings → Models).
 * signed_out: a Claude Code model while Claude Code is installed but not signed in.
 * credit_out: a model paid from the plan's monthly API credit, which Anthropic says is spent (CR1).
 * unavailable: the provider refused a test call for good (for example "no longer available to new
 * users"); `unavailable_reason` says why. Saving the key again, or a passing Test, clears it.
 */
export const ModelStatus = z.enum([
  'ready',
  'needs_key',
  'disabled',
  'not_pulled',
  'signed_out',
  'credit_out',
  'unavailable',
]);

export const ModelInfo = z.object({
  id: z.string(),
  display_name: z.string(),
  provider: z.string(),
  /** The provider's own id ("qwen/qwen3-coder" on OpenRouter); the endpoint explorer asks by it. */
  provider_model: z.string().optional(),
  family: z.string(),
  via: z.enum(['direct', 'controller']),
  context_window: z.number().int(),
  max_output: z.number().int(),
  capabilities: z.array(z.string()),
  price: z.object({
    input_per_mtok: z.number(),
    output_per_mtok: z.number(),
    /** Cheaper hours, where the provider has them (PV1); UTC windows. */
    off_peak: OffPeakPrice.optional(),
  }),
  /** GW2/PV5: where the price came from; absent reads as the provider's own price. */
  price_origin: PriceOrigin.optional(),
  status: ModelStatus,
  /** Who pays for an answer from this model (MD3). */
  billing: ModelBilling,
  /** CR1: a model paid from the monthly API credit while the credit is spent: it cannot answer until the next cycle. */
  credit_exhausted: z.boolean().optional(),
  /**
   * A line's "latest" alias (`<provider>/<line>:latest`, MD4): the model it
   * answers with now. Null or absent for every ordinary model.
   */
  alias_of: z.string().nullable().optional(),
  /** The line this model belongs to (`<provider>/<line>`), when it has one. */
  line_id: z.string().nullable().optional(),
  /** The company pickers group this model under, when it is not simply its provider (OpenRouter's lineup: Meta, Mistral…). */
  company: z.string().optional(),
  /** A previous generation of its line: pickers fold it under "Older" and show the current one. */
  older: z.boolean().optional(),
  /** Retired or deprecated by its provider (MD5); calls to a retired model go to its line's current model. */
  lifecycle: z.enum(['active', 'deprecated', 'retired']).optional(),
  /**
   * False while nothing real stands behind it: a provider with no key, an
   * Ollama model not pulled, a node model with no node. Settings lists only
   * listed models; routing and traces still find the rest by id. Absent means listed.
   */
  listed: z.boolean().optional(),
  /**
   * Why a model is not listed (MD2). no_key: its provider has no saved key. not_pulled / no_node /
   * signed_out: nothing real behind it yet. more: the provider is set up and this is a model beyond
   * its starter three (fast, balanced, best); "Add more models" shows it. retired: the provider
   * retired it. Absent when listed.
   */
  unlisted_reason: z.enum(['no_key', 'not_pulled', 'no_node', 'signed_out', 'more', 'retired']).optional(),
  /** Set with status `unavailable`: the provider's own reason, in a sentence. */
  unavailable_reason: z.string().optional(),
  /** The secret this model needs, so Settings can ask for exactly that key. */
  secret: z.string().nullable(),
  /** The built-in offline test model: answers without a key or a network. */
  offline: z.boolean(),
  /** Added by you in Settings → Models (can be edited and removed); absent for config models. */
  custom: z.boolean().optional(),
  /** OpenAI-compatible endpoint models: where they are served. */
  base_url: z.string().nullable().optional(),
  /**
   * Core's verdict on whether this model's prompts stay on this computer or your network (the one
   * rule, engines/local.ts). The Cockpit shows it and never works it out for itself.
   */
  local: z.boolean().optional(),
  /** What the model's owner said about where it sends prompts; absent reads as `cloud` for an added endpoint. */
  sends_prompts: SendsPrompts.optional(),
  /** The chip's hue you chose; null or absent follows the family. */
  hue: ModelHue.nullable().optional(),
  /**
   * The reasoning efforts this model takes through its provider (EN1, from the provider
   * profile). Empty or absent: no effort chip, and a value sent anyway is dropped.
   */
  effort_levels: z.array(Effort).optional(),
  /** How capable the model is, for routing by need (TR2). Every model has one. */
  tier: ModelTier.optional(),
  /** The same tier in plain words: frontier, standard, small or tiny (best, balanced, fast, tiny stored). */
  tier_label: z.enum(['frontier', 'standard', 'small', 'tiny']).optional(),
  /** Where that tier came from: you, its line, its size, its price, or nothing (then small). */
  tier_source: TierSource.optional(),
});
export type ModelInfo = z.infer<typeof ModelInfo>;

/** POST /models/shown: show one more model of a provider you have a key for, or hide one (MD2). */
export const ShowModelRequest = z.object({ id: z.string().min(1), shown: z.boolean() }).strict();
export type ShowModelRequest = z.infer<typeof ShowModelRequest>;

/* ---- Routing chains (Admin → Routing) ------------------------------------ */

/** One task class's fallback chain: GET /routing items, and the answer to PUT and DELETE. */
export const RoutingChain = z.object({
  task_class: z.string(),
  /** The models routing tries right now, in order: only those that can answer. */
  chain: z.array(z.string()),
  /** False when no model in the chain can answer yet. */
  ok: z.boolean(),
  /** The chain as set, ready or not: your saved order when you have one, otherwise config/routing.yaml. */
  configured: z.array(z.string()),
  /** The chain in config/routing.yaml; DELETE goes back to it. */
  default: z.array(z.string()),
  /** True when a chain saved in Admin → Routing wins over config/routing.yaml. */
  custom: z.boolean(),
});
export type RoutingChain = z.infer<typeof RoutingChain>;

export const RoutingList = z.object({ items: z.array(RoutingChain) });
export type RoutingList = z.infer<typeof RoutingList>;

/**
 * PUT /routing/:task_class: save this order for the task class. Every id
 * must be a known chat model; an empty chain is refused (`routing.chain_empty`).
 */
export const PutRoutingRequest = z.object({ chain: z.array(z.string().min(1).max(200)).max(32) }).strict();
export type PutRoutingRequest = z.infer<typeof PutRoutingRequest>;

/* ---- Adding models (Settings → Models, flow model picker) ------------------ */

/** Where an added model is served. `openai-compatible` covers vLLM, LM Studio, a RunPod proxy URL, a LAN box. */
export const ModelSource = z.enum([
  'openrouter',
  'anthropic',
  'openai',
  'google',
  'openai-compatible',
  /** PV5: a gateway beside OpenRouter; its names come from its own /v1/models, read with your key. */
  'hopscotch',
  /** Cloudflare Workers AI (@cf/... names), on the token and account ID saved for Clef (audit 25 Nov). */
  'cloudflare',
]);
export type ModelSource = z.infer<typeof ModelSource>;

export const AddModelRequest = z
  .object({
    source: ModelSource,
    /** The provider's own model id, e.g. "meta-llama/llama-4-maverick" or "claude-opus-5-5". */
    provider_model: z.string().min(1).max(200),
    display_name: z.string().min(1).max(120).optional(),
    /** For openai-compatible: the server's base URL, ending before /chat/completions (…/v1). */
    base_url: z.string().url().optional(),
    /** For openai-compatible: its API key, stored encrypted; never returned. Omit for none. */
    api_key: z.string().min(1).max(4000).optional(),
    /**
     * For openai-compatible: where this endpoint sends prompts. Absent means `cloud`: a relay on
     * localhost forwards prompts to clouds, so the address alone never proves otherwise.
     */
    sends_prompts: SendsPrompts.optional(),
    family: z.string().min(1).max(60).optional(),
    context_window: z.number().int().positive().max(10_000_000).optional(),
    max_output: z.number().int().positive().max(1_000_000).optional(),
    capabilities: z.array(z.enum(['tools', 'vision', 'reasoning', 'json', 'audio'])).optional(),
    price: z.object({ input_per_mtok: z.number().min(0), output_per_mtok: z.number().min(0) }).optional(),
    enabled: z.boolean().default(true),
    hue: ModelHue.optional(),
  })
  .strict();
export type AddModelRequest = z.infer<typeof AddModelRequest>;

/** PATCH /models/:id for an added model; config models only take `enabled` and `hue`. */
export const PatchModelRequest = z
  .object({
    enabled: z.boolean().optional(),
    display_name: z.string().min(1).max(120).optional(),
    family: z.string().min(1).max(60).optional(),
    context_window: z.number().int().positive().max(10_000_000).optional(),
    max_output: z.number().int().positive().max(1_000_000).optional(),
    capabilities: z.array(z.enum(['tools', 'vision', 'reasoning', 'json', 'audio'])).optional(),
    price: z.object({ input_per_mtok: z.number().min(0), output_per_mtok: z.number().min(0) }).optional(),
    base_url: z.string().url().optional(),
    /** Replace the endpoint's key (openai-compatible only). */
    api_key: z.string().min(1).max(4000).optional(),
    /** Where this endpoint sends prompts (openai-compatible only). A privacy setting: the paired browser's alone. */
    sends_prompts: SendsPrompts.optional(),
    /** Use a key already in the encrypted store, by name; null sends no key (openai-compatible only). */
    secret: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]{1,79}$/, 'A key name, like MY_SERVER_KEY')
      .nullable()
      .optional(),
    /** The chip's hue; null goes back to the family's. */
    hue: ModelHue.nullable().optional(),
    /** Pin the model's tier; null goes back to the one worked out for it (TR2). */
    tier: ModelTier.nullable().optional(),
  })
  .strict();
export type PatchModelRequest = z.infer<typeof PatchModelRequest>;

/** One model a source offers, for picking before adding. */
export const CatalogueModel = z.object({
  provider_model: z.string(),
  display_name: z.string(),
  context_window: z.number().int().nullable(),
  max_output: z.number().int().nullable(),
  price: z.object({ input_per_mtok: z.number(), output_per_mtok: z.number() }).nullable(),
  capabilities: z.array(z.string()),
  family: z.string(),
  description: z.string().nullable(),
  /** Already in your registry. */
  added: z.boolean(),
});
export type CatalogueModel = z.infer<typeof CatalogueModel>;

/** POST /models/catalogue: list what a source offers (OpenRouter's catalogue, or an endpoint's /v1/models). */
export const CatalogueRequest = z
  .object({
    source: ModelSource,
    base_url: z.string().url().optional(),
    api_key: z.string().min(1).max(4000).optional(),
    q: z.string().max(200).optional(),
  })
  .strict();
export type CatalogueRequest = z.infer<typeof CatalogueRequest>;

/* ---- Approvals (Phase 2) ------------------------------------------------- */

export const ApprovalNote = z.object({
  kind: z.enum(['changed', 'lapsed', 'partial', 'failed', 'repeat']),
  text: z.string(),
});
export type ApprovalNote = z.infer<typeof ApprovalNote>;

export const Approval = z.object({
  id: z.string(),
  run_id: z.string(),
  thread_id: z.string().nullable(),
  tool: z.string(),
  action: z.string(),
  resource: z.string(),
  tier: z.enum(['gated', 'critical']),
  args_preview: z.unknown(),
  /** The full arguments, editable before approving (when args_editable). */
  args: z.unknown().optional(),
  /** Whether this tool accepts changed arguments on approval (absent: no). */
  args_editable: z.boolean().optional(),
  suggestions: z.array(z.string()),
  status: z.enum(['pending', 'approved', 'denied', 'expired', 'cancelled']),
  created_at: z.string(),
  expires_at: z.string().nullable(),
  /**
   * Why this question is not the plain first one, when it is not: the call changed after an earlier
   * answer, the earlier answer ran out, or an earlier try of the same call ran, part ran or failed.
   * Core writes the text (docs/permissions.md, "An approval belongs to the call you saw").
   */
  note: ApprovalNote.nullable().optional(),
  /**
   * SC34: why the gate asks, when a rule asks rather than the tool's own tier: the rule's id
   * (taint.outward, ntk.ask, safety.harm_intent, floor.…) and its sentence.
   */
  why: z
    .object({ rule: z.string().max(80), text: z.string().max(600) })
    .nullable()
    .optional(),
  /** SC4: the need-to-know check that asked: kinds of detail found, never the text. */
  need_to_know: NeedToKnowInfo.nullable().optional(),
  /** R1: the tier this call ran under, and the scope that decided it ("Auto, set for this notebook"). */
  autonomy: AutonomyResolution.optional(),
  /**
   * R1: what "Allow similar" would cover, worked out by Core from the real call (Balanced: in this thread;
   * Auto: in the scope the tier was set for). Absent in Manual, for critical calls and for calls that never
   * generalise (then `never_generalise` says why).
   */
  similar: SimilarOffer.nullable().optional(),
  never_generalise: z
    .object({ code: NeverGeneralise, text: z.string().max(300) })
    .strict()
    .nullable()
    .optional(),
});
export type Approval = z.infer<typeof Approval>;

/* ---- Onboarding (Phase 2) ------------------------------------------------ */

export const ProviderId = z.enum([
  'anthropic',
  'openai',
  'google',
  'openrouter',
  'ollama',
  // PV1: first-class key-billed providers (gateway/profiles.ts).
  'deepseek',
  'moonshot',
  'minimax',
  'zai',
  'qwen',
  'xai',
  'mistral',
]);
export type ProviderId = z.infer<typeof ProviderId>;

export const SetupStatus = z.object({
  complete: z.boolean(),
  /** R1: the global autonomy tier as its preset id (careful = Manual); `hands_off` is no longer written. */
  preset: z.enum(['careful', 'balanced', 'hands_off', 'auto']).nullable(),
  providers: z.array(
    z.object({
      id: ProviderId,
      display_name: z.string(),
      configured: z.boolean(),
      /** Ollama needs no key, only a reachable server. */
      needs_key: z.boolean(),
    }),
  ),
  /** The offline test model is available (no key needed). */
  offline_model: z.boolean(),
});
export type SetupStatus = z.infer<typeof SetupStatus>;

export const ProviderTestRequest = z
  .object({
    provider: ProviderId,
    key: z.string().min(1).max(500).optional(),
    base_url: z.string().url().optional(),
    /** Anthropic personal keys (sk-ant-usr-): the workspace each call bills. */
    workspace_id: AnthropicWorkspaceId.optional(),
    /** Providers with regions (Moonshot, MiniMax, Qwen, Z.ai): the region the key was made in. */
    region: ProviderRegionId.optional(),
    /**
     * Test the key already saved instead of a pasted one (for example after
     * choosing another region). The key never leaves Core.
     */
    use_saved: z.boolean().optional(),
    /** Store the key once it passes. */
    save: z.boolean().default(true),
  })
  .strict();

export const ProviderTestResponse = z.object({
  ok: z.literal(true),
  provider: ProviderId,
  /** The model the test answered with; null when the key was checked without spending a token. */
  model: z.string().nullable(),
  latency_ms: z.number(),
  /** Models switched on because this provider now works. */
  enabled: z.array(z.string()),
  /**
   * Configured models the provider's own list does not offer to this key. They
   * stay off. Empty when the list was not read or offers them all.
   */
  not_offered: z.array(z.object({ id: z.string(), display_name: z.string() })),
});
export type ProviderTestResponse = z.infer<typeof ProviderTestResponse>;

export const MemoryCapture = z.enum(['auto_confident', 'propose_all', 'off']);

export const SetupCompleteRequest = z
  .object({
    /** R1: Manual (careful), Balanced or Auto. `hands_off` is still accepted and saved as Auto. */
    preset: z.enum(['careful', 'balanced', 'hands_off', 'auto']),
    /** How memory capture behaves (used from Phase 4). */
    memory_capture: MemoryCapture.optional(),
    /** Anything the user wants remembered from the start. */
    about: z.string().max(4_000).optional(),
  })
  .strict();

/* ---- Drafts and UI state (Phase 2) --------------------------------------- */

export const Draft = z.object({ text: z.string().max(200_000), updated_at: z.string().optional() });
export type Draft = z.infer<typeof Draft>;
