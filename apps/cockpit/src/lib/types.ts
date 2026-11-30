/**
 * ------------------------------------------------------------------
 *  Title    |  Cockpit view types
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes screens render. Wire types come from
 *           |  @nvx/contracts; these are the view-side projections
 *           |  (a thread path with display segments, tree nodes with
 *           |  branch colour) that the API layer maps into.
 *  Note     |  Messages from Core carry their parts and render as
 *           |  streaming markdown; demo fixtures hand-build `blocks`
 *           |  (with claims and citations) until Phase 3/4 produce
 *           |  those from real answers.
 * ------------------------------------------------------------------
 */

import type {
  AutonomyResolution,
  ModelBilling,
  NeedToKnowInfo,
  Part,
  PriceOrigin,
  SimilarOffer,
} from '@nvx/contracts';
import type { OffPeakRates } from '../models/offPeak';

export type Hue = 'coral' | 'amber' | 'jade' | 'cyan' | 'azure' | 'magenta' | 'chalk';

export interface ModelView {
  id: string;
  name: string;
  provider: string;
  hue: Hue;
  /** The model's family as its provider names it (MI1): the mark's colour and shape follow it. */
  family?: string;
  via: 'direct' | 'controller';
  contextWindow: number;
  note?: string;
  /** From Core: whether it can answer now. Fixtures are always ready. */
  status?: 'ready' | 'needs_key' | 'disabled' | 'not_pulled' | 'signed_out' | 'credit_out' | 'unavailable';
  /** Who pays for an answer (MD3). Absent only in hand-made fixtures. */
  billing?: ModelBilling;
  /** Price per million tokens, in dollars; 0 when not priced (plans, local). */
  price?: { in: number; out: number; offPeak?: OffPeakRates; origin?: PriceOrigin };
  /** Nothing real behind it yet (no key, not pulled, no node): Settings leaves it out. */
  unlisted?: boolean;
  /** Why it is unlisted (MD2); 'more' means "Add more models" offers it. */
  unlistedReason?: 'no_key' | 'not_pulled' | 'no_node' | 'signed_out' | 'more' | 'retired';
  offline?: boolean;
  /** False for embedding and rerank models: listed in settings, never chosen for chat. */
  chat?: boolean;
  /** EN1: the reasoning efforts its provider takes; absent: no effort chip. */
  effortLevels?: readonly import('@nvx/contracts').Effort[];
  /** The model can reason (its effective capabilities say so): the thread shows the Thinking toggle. */
  reasoning?: boolean;
  /** Added in Settings → Models: can be edited and removed. */
  custom?: boolean;
  /** Where an OpenAI-compatible model is served. */
  baseUrl?: string | null;
  /** The hue you chose for its chip; absent follows the family. */
  chosenHue?: Hue;
  /** The name of the stored key it uses, if any. */
  keyName?: string | null;
  /** What its owner said about where it sends prompts; absent reads as the cloud. */
  sendsPrompts?: import('@nvx/contracts').SendsPrompts;
  /** It runs on this computer or a node you control (scopes count it as local). */
  local?: boolean;
  /** OpenRouter models: the OpenRouter id, for the endpoint explorer and routing. */
  openrouter?: string;
  /** A line's "latest" entry: the concrete model it answers with now (MD4). */
  aliasOf?: string;
  /** The line this model belongs to (`<provider>/<line>`). */
  lineId?: string;
  /** The company pickers group it under, for OpenRouter's lineup (Meta, Mistral…); absent for a provider's own models. */
  company?: string;
  /** A previous generation of its line: pickers fold it under "Older". */
  older?: boolean;
  /** How capable it is, for routing by need, and where that came from (TR2). */
  tier?: import('@nvx/contracts').ModelTier;
  tierSource?: import('@nvx/contracts').TierSource;
  /** Retired models are not offered in pickers (MD5). */
  lifecycle?: 'active' | 'deprecated' | 'retired';
}

export interface NotebookView {
  id: string;
  title: string;
  sources: number;
  threads: number;
  updatedAt: string;
  description?: string | null;
  icon?: string | null;
  /** An identity-ramp hue name; null takes the default. */
  color?: string | null;
  pinned?: boolean;
  notes?: number;
  archived?: boolean;
  /** Grounded mode: every answer here is fact-checked when it finishes. */
  grounded?: boolean;
  /** Fact-checks here may also look claims up on the web (FC4). */
  check_on_web?: boolean;
  /** Mission-critical checks: standard tier or better, two checkers (TR3). */
  critical?: boolean;
  /** Its checks are shared with your other notebooks (SI1). */
  share_checks?: boolean;
  /** S1: how sources reach the model; null or absent follows the model. */
  sourcesMode?: 'up_front' | 'look' | 'both' | null;
  /** S2: the sources marked Always include, oldest mark first. */
  alwaysInclude?: string[];
}

export interface ThreadSummary {
  id: string;
  title: string;
  notebookId: string | null;
  updatedAt: string;
  branches: number;
  live?: boolean;
  /** The run is waiting on you (an approval). */
  waiting?: boolean;
  /** An answer arrived since you last opened the thread. */
  unread?: boolean;
  pinned?: boolean;
  archived?: boolean;
  /** Came from a Claude Code session, so it can be synced from it. */
  fromClaudeCode?: boolean;
  /** CC1: which engine works in this thread (Claude Code, the lab, an ACP agent); absent for a plain chat. */
  engine?: 'claude_code' | 'lab' | 'acp';
  /** CC1: the folder an engine thread works in, by its last part ("nvx_ancile"). */
  project?: string;
  /** W2: your tags on the thread. Absent: none. */
  tags?: string[];
  /** AM1: a message from another thread may wake it (only while its autonomy is Auto). Absent: it waits for the next turn. */
  mailWake?: boolean;
}

export type Verdict = 'verified' | 'unverified' | 'contradicted';

export interface Span {
  text: string;
  cite?: number;
  claim?: { id: string; verdict: Verdict };
  code?: boolean;
}

export type Block =
  | { kind: 'p'; spans: Span[] }
  | { kind: 'ul'; items: Span[][] }
  | { kind: 'h'; text: string };

export interface CitationView {
  marker: number;
  sourceId: string;
  title: string;
  quote: string;
  location: string;
}

export interface MessageView {
  id: string;
  parentId: string | null;
  role: 'user' | 'assistant';
  /** Hand-built display segments (demo fixtures). */
  blocks: Block[];
  /** Provider-neutral parts from Core, rendered as markdown and tool steps. */
  parts?: Part[];
  modelId: string | null;
  fallback?: { from: string; reason: string };
  siblings?: { index: number; count: number; ids?: string[] };
  citations?: CitationView[];
  confidence?: number;
  usage?: { tokens: number; costUsd: number; ms?: number; estimated?: boolean };
  /** The usage as Core recorded it (cache figures, rates, calls): the receipt reads this. */
  rawUsage?: import('@nvx/contracts').Usage;
  createdAt: string;
  status?: 'complete' | 'streaming' | 'pending' | 'stopped' | 'error';
  /** The run producing this message, while it is still running. */
  runId?: string | null;
  /** Who wrote it when it is not a configured model (the lab). */
  modelName?: string | null;
  /** A lab answer: its run (for changes and undo) and whether it was undone. */
  lab?: { runId: string; undone: boolean } | null;
  /** Shown under a failed answer; `code` picks its action (Start node for compute.node_stopped). */
  error?: {
    title: string;
    hint: string;
    code?: string;
    /** model.pinned_unavailable: dearer models to choose instead. */
    options?: { model_id: string; name: string; price?: string }[];
  } | null;
  /** What Core recorded about how this answer was made (models tried, sources found). */
  provenance?: import('./mappers').Provenance;
  /** Only tool results, already shown in the answer before it: kept for the branch, not drawn. */
  folded?: boolean;
  /** Imported from Claude Code: where it compacted the conversation (drawn as a divider). */
  compactBoundary?: boolean;
  /** Imported from Claude Code: conversations its subagents had for this answer. */
  subagents?: SubagentView[];
  /** Imported from Claude Code: a turn that is not a conversation bubble (a command, a notice). */
  cc?: CcEvent;
}

/** What Claude Code recorded besides prompts and answers, drawn as quiet rows. */
export type CcEvent =
  /** `terminal`: in a thread other models answer too, shown as one folded terminal entry. */
  | { kind: 'compact_boundary'; summary: string | null; terminal?: boolean }
  | { kind: 'compact_summary'; summary: string; terminal?: boolean }
  | { kind: 'command'; name: string | null; args: string | null; output: string | null }
  | {
      kind: 'notification';
      source: 'task' | 'session' | 'agent' | 'system';
      title: string;
      from: string | null;
      status: string | null;
      body: string;
    }
  | { kind: 'interrupted' }
  /** Entries this version of NVX Ancile cannot show yet (kept as written). */
  | { kind: 'unknown'; count: number /** The kinds Claude Code named, when it did. */; types?: string[] };

export interface SubagentView {
  /** The tool call that started it, when Claude Code said. */
  callId: string | null;
  title: string | null;
  turns: { role: 'user' | 'assistant'; text: string }[];
}

export interface ThreadView {
  id: string;
  title: string;
  notebookId: string | null;
  tldr?: string;
  messages: MessageView[];
  /** The model this thread asks first, if one was chosen. */
  model?: string | null;
  /** A run still producing the last message: attach its stream. */
  activeRun?: { id: string; messageId: string | null } | null;
  /** RL7, RL8: a run in this thread that stalled, or was interrupted and waits for you. */
  attention?: import('@nvx/contracts').RunAttention | null;
  /** The Claude Code session this thread came from, if it did. */
  claudeCode?: import('@nvx/contracts').ClaudeCodeBinding | null;
  /** EN1: the reasoning effort chosen for this thread; null or absent: the model's default. */
  effort?: import('@nvx/contracts').Effort | null;
  /** W3: the persona chosen for this thread (prompts/PersonaPicker.tsx); null or absent: none. */
  personaId?: string | null;
  /** Extended thinking is on for this thread. */
  thinking?: boolean;
  /**
   * Paging (lib/threadPages.ts): the path's head, how many messages it has,
   * the id of the first one loaded (the cursor for the page before it) and
   * whether earlier ones remain on Core. Absent for demo data (all loaded).
   */
  headId?: string | null;
  total?: number;
  cursor?: string | null;
  hasMore?: boolean;
}

export interface TreeNodeView {
  id: string;
  parentId: string | null;
  role: 'user' | 'assistant';
  preview: string;
  modelId: string | null;
  collapsed: number;
  branch: { name: string; hue: Hue } | null;
  active: boolean;
}

export interface SourceView {
  id: string;
  title: string;
  kind: 'file' | 'url' | 'text' | 'thread';
  status: 'queued' | 'ready' | 'enriching' | 'embedding' | 'extracting' | 'stale' | 'failed';
  detail: string;
  contextLevel: 'off' | 'insights' | 'full';
  tags: string[];
  uri?: string | null;
  mime?: string | null;
  bytes?: number | null;
  summary?: string | null;
  chunks?: number;
  pages?: number | null;
  /** 0..1 while a stage reports counts. */
  progress?: number | null;
  error?: { title: string; hint: string; code?: string } | null;
  duplicateOf?: { sourceId: string; title: string; kind: string } | null;
  createdAt?: string;
  /** Who wrote it, when known (ROADMAP S6). */
  author?: string | null;
  /** When it was published, YYYY-MM-DD. */
  publishedOn?: string | null;
  /** ISO 639-1 code: detected, or set by hand. */
  language?: string | null;
  /** SR2: the version answers read now (0 until the first is ready) and how many versions are listed. */
  version?: number;
  versions?: number;
  /** The version being read to replace the current one; the current one still answers meanwhile. */
  pendingVersion?: number | null;
  /** A replacement is being read (or failed): the old version still answers, so the card stays usable. */
  replacing?: boolean;
}

export interface EvidenceView {
  claimId: string;
  claim: string;
  verdict: Verdict;
  confidence: number;
  support: { source: string; quote: string; stance: 'supports' | 'contradicts' }[];
  rationale: string;
}

export interface PendingApproval {
  id: string;
  runId?: string;
  threadId?: string | null;
  tool: string;
  action: string;
  resource: string;
  tier: 'gated' | 'critical';
  argsPreview: string;
  /** The full arguments, when the tool accepts changed ones (argsEditable). */
  args?: unknown;
  /** Approve once with changed arguments (a live Claude Code session's tool calls, today). */
  argsEditable?: boolean;
  suggestions: string[];
  reason: string;
  /** Why this is not the plain first question (the call changed, an earlier answer ran out, an earlier try ran): Core's words. */
  note?: string;
  /** SC34: the rule that asked (taint.outward, ntk.ask, safety.harm_intent, floor.…), when a rule did. */
  rule?: string;
  /** SC4: what the need-to-know check found: kinds of detail, never the text. */
  needToKnow?: NeedToKnowInfo;
  /** R1: the tier this call runs under, and the scope that decided it. */
  autonomy?: AutonomyResolution;
  /** R1: what "Allow similar" covers (Balanced: this thread; Auto: the tier's scope), worked out by Core. */
  similar?: SimilarOffer;
}

export interface ServiceHealth {
  service: string;
  status: 'ok' | 'degraded' | 'down' | 'restarting';
  latencyMs: number | null;
  detail: string;
  failures: number;
}

export interface LiveState {
  modelId: string;
  context: { ratio: number; used: number; window: number };
  node: { name: string; state: 'running' | 'stopped' | 'waking' | 'error'; rate: number } | null;
  approvals: number;
  health: 'ok' | 'degraded' | 'down';
}
