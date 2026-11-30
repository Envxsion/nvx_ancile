/**
 * ------------------------------------------------------------------
 *  Title    |  Engines: one thread, any model
 *  Ref      |  docs/engines.md · docs/claude-code.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes for answering a thread's turns with more than
 *           |  one engine: NVX Ancile's own gateway (every configured
 *           |  model), the person's own Claude Code, and later other
 *           |  agent CLIs. A thread keeps its Claude Code binding while
 *           |  any turn may go to any model.
 *  How      |  The engine is chosen per message from the model id
 *           |  (`claude-code/<model>` is Claude Code). Each engine gets
 *           |  the thread's context assembled for it within its own
 *           |  budget (docs/engines.md), and the answer records how.
 *  Note     |  Engine kinds are an open set: `gateway` and
 *           |  `claude_code` today; a future adapter (Codex, Gemini CLI)
 *           |  adds its own lower-case kind without a contract change.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { ModelBilling } from './billing';
import { ClaudeCodeQueuedResult } from './claudecode';
import { CredentialId } from './credentials';

/** Model ids with this prefix are answered by Claude Code (`claude-code/opus`, `claude-code/default`). */
export const CLAUDE_CODE_MODEL_PREFIX = 'claude-code/';
/** The provider name Claude Code's models carry in the model registry (Mode A). */
export const CLAUDE_CODE_PROVIDER = 'claude_code';

/**
 * CR1: `claude-code/<model>@credit` is the same Claude Code model run with an
 * Anthropic API key, so it spends the plan's monthly API credit instead of the
 * plan's usage limits. The plain id keeps using the plan sign-in.
 */
export const CREDIT_MODEL_SUFFIX = '@credit';
export const isCreditModel = (id: string | null | undefined): boolean =>
  !!id && id.startsWith(CLAUDE_CODE_MODEL_PREFIX) && id.endsWith(CREDIT_MODEL_SUFFIX);
/** The plan twin of a credit id (any other id comes back unchanged). */
export const planIdOf = (id: string): string =>
  id.endsWith(CREDIT_MODEL_SUFFIX) ? id.slice(0, -CREDIT_MODEL_SUFFIX.length) : id;
export const creditIdOf = (id: string): string => `${planIdOf(id)}${CREDIT_MODEL_SUFFIX}`;

export const isClaudeCodeModel = (id: string | null | undefined): boolean =>
  !!id && id.startsWith(CLAUDE_CODE_MODEL_PREFIX);

/** `gateway`, `claude_code`, or a future adapter's own kind. */
export const EngineKind = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);
export type EngineKind = z.infer<typeof EngineKind>;
export const KNOWN_ENGINES = ['gateway', 'claude_code'] as const;

export const EngineCapabilities = z.object({
  streaming: z.boolean(),
  /** It can call NVX Ancile's tools (always through the permission gate). */
  tools: z.boolean(),
  images: z.boolean(),
  /**
   * It keeps its own conversation (a Claude Code session): NVX Ancile never
   * re-sends it its own history, only a digest of what other engines said.
   */
  own_context: z.boolean(),
  /** Tokens it can read at once; null when the engine manages its own context. */
  context_window: z.number().int().positive().nullable(),
});
export type EngineCapabilities = z.infer<typeof EngineCapabilities>;

/** GET /engines: one engine and whether it can answer now. */
export const EngineInfo = z.object({
  id: z.string(),
  kind: EngineKind,
  display_name: z.string(),
  available: z.boolean(),
  /** Why it cannot answer now, in words; null when it can. */
  reason: z.string().nullable(),
  capabilities: EngineCapabilities,
  /** Model ids that choose this engine (for Claude Code: `claude-code/…`). */
  model_prefix: z.string().nullable(),
});
export type EngineInfo = z.infer<typeof EngineInfo>;

export const EngineList = z.object({ items: z.array(EngineInfo) });
export type EngineList = z.infer<typeof EngineList>;

/**
 * POST /threads/:id/turns: one turn, answered by whichever engine the
 * model chooses. In a thread bound to a Claude Code session, no model (or
 * a `claude-code/…` model) carries the session on; any other model answers
 * through the gateway and the thread keeps its binding.
 */
export const SendTurnRequest = z
  .object({
    text: z.string().min(1).max(200_000),
    /** The message this turn answers from; absent: the thread's active head. */
    parent_id: z.string().nullable().optional(),
    /** Any model id, `claude-code/<model>` included; absent: the thread decides. */
    model: z.string().max(200).nullable().optional(),
    /** Claude Code only; "auto" lets Claude Code pick. */
    effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'auto']).nullable().optional(),
    /** Source ids to ground this turn on. */
    source_ids: z.array(z.string()).max(50).optional(),
    /** Images attached to this turn (POST /threads/:id/images); the model must see images (docs/images.md). */
    image_ids: z.array(z.string().max(60)).max(8).optional(),
    /** Files attached to this turn only (POST /threads/:id/attachments, CH6). Not for Claude Code threads: they read a path. */
    attachment_ids: z.array(z.string().max(60)).max(5).optional(),
    /** Claude Code only: fork the session even from its latest message. */
    as_branch: z.boolean().optional(),
    /** Claude Code only (HO2c): hand a run's task record to it as text before the prompt. */
    handoff_run_id: z.string().min(1).max(120).optional(),
    /** Claude Code only (CC5): start the session from a handoff pack, as text before the prompt. */
    handoff_pack_id: z.string().min(1).max(120).optional(),
    /** Gateway only. */
    task_class: z.string().max(80).optional(),
    /**
     * CLI session engines (Claude Code): wait instead of failing or
     * branching while the thread answers or a terminal holds the session.
     * The answer is then a ClaudeCodeQueuedResult (CC6).
     */
    queue_if_busy: z.boolean().optional(),
    idempotency_key: z.string().min(8).max(200),
  })
  .strict();
export type SendTurnRequest = z.infer<typeof SendTurnRequest>;

export const SendTurnResult = z.object({
  run_id: z.string(),
  user_message_id: z.string(),
  /** The answer being written (null only from an engine that names it later). */
  assistant_message_id: z.string().nullable(),
  engine: EngineKind,
  /** The model asked for, as given (null: the engine's default). */
  model_id: z.string().nullable(),
  /**
   * The one-line notice the composer shows when this turn sends thread
   * context to Claude Code ("This thread's context will be sent to Claude
   * Code"); null when nothing of the thread leaves for it.
   */
  context_notice: z.string().nullable(),
  /**
   * Claude Code only: the turn went on in a branch by itself, because a
   * Claude Code process outside NVX Ancile has the session open.
   */
  branched: z.enum(['open_in_terminal']).nullable().optional(),
});
export type SendTurnResult = z.infer<typeof SendTurnResult>;

/** POST /threads/:id/turns: a turn that started, or (queue_if_busy) one that waits. */
export const SendTurnOutcome = z.union([SendTurnResult, ClaudeCodeQueuedResult]);
export type SendTurnOutcome = z.infer<typeof SendTurnOutcome>;

/** The notice text, one line, for the composer and the run event. */
export const CLAUDE_CODE_CONTEXT_NOTICE = "This thread's context will be sent to Claude Code";
/** The notice when all that goes is a note on the notebook's sources (no turns, no summary). */
export const CLAUDE_CODE_SOURCES_NOTICE = 'A note on the sources that changed will be sent to Claude Code';

/** The notice that says what a turn actually sends: the thread's context, or only a note on its sources. */
export function claudeCodeContextNotice(r: {
  foreign_turns: number;
  seeded_from_summary: boolean;
  source_notes?: number;
}): string {
  return r.foreign_turns === 0 && !r.seeded_from_summary && (r.source_notes ?? 0) > 0
    ? CLAUDE_CODE_SOURCES_NOTICE
    : CLAUDE_CODE_CONTEXT_NOTICE;
}

/**
 * The turn "Finish on another model" sends after Claude Code stopped at its
 * plan limit. The other model reads the thread through the engines'
 * context assembly (the summary, digests of Claude Code's steps), so it
 * can carry the work on.
 */
export const CONTINUE_AFTER_LIMIT = 'Continue from where Claude Code stopped';

/**
 * Header every Cockpit window sends with its own random id, so Core can
 * tell two windows (or later a phone) sending into one thread apart
 * (the per-thread send lock, docs/api.md). Never a secret, never stored
 * beyond the lock's lease.
 */
export const CLIENT_ID_HEADER = 'x-ancile-client';

/**
 * provenance.engine_context on an answer: what its engine was given and
 * why, for the "Why did the AI say this?" view.
 */
export const EngineContextReport = z.object({
  engine: EngineKind,
  /** Gateway: the model's window, what was kept back for the answer, and what was used. */
  window: z.number().int().nonnegative().nullable(),
  reserve: z.number().int().nonnegative(),
  tokens: z.number().int().nonnegative(),
  /** The compaction summary used in place of the older path, if one was. */
  summary_id: z.string().nullable(),
  /** Messages sent as they are (tool steps still collapsed to one-line digests). */
  verbatim: z.number().int().nonnegative(),
  /** Tool calls and results collapsed to one-line digests. */
  digested: z.number().int().nonnegative(),
  /** Older messages brought back because they bear on the question. */
  recalled: z.array(z.string()),
  /** Messages left out to fit the budget. */
  dropped: z.number().int().nonnegative(),
  /** Claude Code: turns by other engines given to it as a digest. */
  foreign_turns: z.number().int().nonnegative().default(0),
  /** Claude Code: the session was started afresh from NVX Ancile's summary. */
  seeded_from_summary: z.boolean().default(false),
  /** Claude Code: notes on the notebook's sources (added or removed since its last turn) sent with it. */
  source_notes: z.number().int().nonnegative().optional(),
  /**
   * About how many tokens the whole path would have been, sent as it is
   * (every message, tool output in full, no summary): what context assembly
   * saved is this less `tokens`. Recorded since track E; absent before.
   */
  full_tokens: z.number().int().nonnegative().optional(),
});
export type EngineContextReport = z.infer<typeof EngineContextReport>;

/**
 * NVX Ancile's own instructions for a thread or notebook, which every
 * engine follows: the gateway as part of its system prompt, Claude Code
 * in its appended system note (kept short and stable for prompt caching).
 */
export const AncileInstructions = z.object({
  /** How to answer here, in your words. */
  instructions: z.string().max(4_000).default(''),
  /** Who the assistant is here (a short persona). */
  persona: z.string().max(1_000).default(''),
});
export type AncileInstructions = z.infer<typeof AncileInstructions>;

export const PutInstructionsRequest = z
  .object({
    instructions: z.string().max(4_000).optional(),
    persona: z.string().max(1_000).optional(),
  })
  .strict();
export type PutInstructionsRequest = z.infer<typeof PutInstructionsRequest>;

/** GET /threads/:id/instructions: the thread's own, its notebook's, and what an engine is given. */
export const InstructionsView = z.object({
  thread: AncileInstructions,
  notebook: AncileInstructions.nullable(),
  /** The note as engines receive it (the thread wins over its notebook, field by field). */
  effective: z.string(),
});
export type InstructionsView = z.infer<typeof InstructionsView>;

/* ---- EH1a: engines over the Agent Client Protocol ------------------------------------------------ */

/** Model ids with this prefix are answered by an engine over ACP (`acp/deepseek`). */
export const ACP_MODEL_PREFIX = 'acp/';
export const isAcpModel = (id: string | null | undefined): boolean => !!id && id.startsWith(ACP_MODEL_PREFIX);
/** The engine id inside `acp/<id>` (an optional `:<model>` after it is the engine's own model name). */
export const acpEngineOf = (id: string | null | undefined): string | null => {
  if (!id || !isAcpModel(id)) return null;
  const rest = id.slice(ACP_MODEL_PREFIX.length);
  return rest.split(':', 1)[0] || null;
};
/** The engine's own model name from `acp/<id>:<model>`, or null for its default. */
export const acpModelOf = (id: string | null | undefined): string | null => {
  if (!id || !isAcpModel(id)) return null;
  const rest = id.slice(ACP_MODEL_PREFIX.length);
  const i = rest.indexOf(':');
  return i < 0 || i === rest.length - 1 ? null : rest.slice(i + 1);
};
/** The ledger value for a run an ACP engine answered (`acp:<id>`; RL1's engine column takes it as is). */
export const acpLedgerEngine = (engineId: string): string => `acp:${engineId}`;

export const EngineTransport = z.enum(['acp', 'native']);
export type EngineTransport = z.infer<typeof EngineTransport>;

/** The maker's words about other apps driving their tool: GR36. */
export const TERMS_VERDICTS = ['allowed', 'conditions', 'unclear', 'against'] as const;
export const TermsVerdict = z.enum(TERMS_VERDICTS);
export type TermsVerdict = z.infer<typeof TermsVerdict>;

/** Whether the engine is signed in, as the engine itself reports it. Ancile never reads the sign-in. */
export const ENGINE_SIGN_IN = ['signed_in', 'signed_out', 'unknown', 'not_needed'] as const;
export const EngineSignIn = z.enum(ENGINE_SIGN_IN);
export type EngineSignIn = z.infer<typeof EngineSignIn>;

/**
 * What an engine can do and who enforces its permissions. Declared before a session and
 * never widened by it. Ancile's gate always decides first; `ancile_gate_and_engine` says the
 * engine also has rules of its own, which still apply when they are stricter.
 */
export const EngineCapabilityRecord = z
  .object({
    permissions: z.enum(['ancile_gate', 'ancile_gate_and_engine']),
    /** The engine asks Ancile to read and write files (Ancile's gate decides each). */
    files_via_ancile: z.boolean(),
    /** The engine asks Ancile to run commands (Ancile's gate decides each). */
    terminal_via_ancile: z.boolean(),
    images: z.boolean(),
    /** The engine can load an earlier session of its own. */
    resumes_sessions: z.boolean(),
    /** The engine reports tokens or cost for a turn. False: Ancile shows an estimate marked as one. */
    reports_usage: z.boolean(),
    /** What the engine sends to its maker's servers leaves this machine. */
    data_leaves_machine: z.boolean(),
  })
  .strict();
export type EngineCapabilityRecord = z.infer<typeof EngineCapabilityRecord>;

/** How the maker ships it. */
export const EngineInstall = z.object({
  method: z.enum(['npm', 'binary', 'brew', 'manual']),
  /** The package or download, as the maker names it. */
  package: z.string().nullable(),
  /** The command the engine runs as, with its arguments. */
  command: z.array(z.string()).min(1),
  /** The maker's page for the engine. */
  docs_url: z.string(),
  /** The maker publishes a hash or signature that Ancile checks (npm's integrity field counts). */
  integrity_checked: z.boolean(),
});
export type EngineInstall = z.infer<typeof EngineInstall>;

export const EngineTerms = z.object({
  verdict: TermsVerdict,
  /** The vendor's own words, quoted, or null when it says nothing. */
  words: z.string().nullable(),
  source_url: z.string().nullable(),
  /** The person accepted ("Use anyway", or confirmed an unclear verdict once). */
  accepted: z.boolean(),
  /** EH1b: the day the words were read on the maker's page (YYYY-MM-DD). Absent from an older Core. */
  checked_on: z.string().nullable().optional(),
  /** EH1b: the condition a verdict of `conditions` carries, in one plain line ("Personal, interactive use only."). */
  condition: z.string().nullable().optional(),
  /** EH1b: one more plain line the card shows, such as a protocol in preview or evidence that is a staff reply. */
  note: z.string().nullable().optional(),
  /** EH1b (PV2 §3): the plan allows only work a person starts and can watch; schedules and triggers may not use it. */
  interactive_only: z.boolean().optional(),
});
export type EngineTerms = z.infer<typeof EngineTerms>;

/* EH1b: what a card adds (declared before the card). */

/**
 * A sign-in running (or that ran) in a terminal tab. The person types in the engine's own program; NVX Ancile
 * never reads what it prints. When it ends, the card checks again.
 */
export const EngineSignInSession = z.object({
  terminal_id: z.string(),
  /** The program and its arguments, as started (never a secret: a sign-in command takes none). */
  command: z.string(),
  started_at: z.string(),
  /** running, or how it ended: done (exit 0), failed (another exit code), closed (the tab was closed first). */
  state: z.enum(['running', 'done', 'failed', 'closed']),
  exit_code: z.number().int().nullable(),
  ended_at: z.string().nullable(),
});
export type EngineSignInSession = z.infer<typeof EngineSignInSession>;

/** Turns an engine answered through NVX Ancile: NVX Ancile's own count, never the plan's. */
export const EngineUsageCount = z.object({
  turns_5h: z.number().int().nonnegative(),
  turns_7d: z.number().int().nonnegative(),
});
export type EngineUsageCount = z.infer<typeof EngineUsageCount>;

/** One window of a plan's allowance, as the engine itself reports it (never a private endpoint). */
export const EngineAllowanceWindow = z.object({
  /** "5 hours", "week" or the engine's own name for it. */
  label: z.string().max(40),
  used_percent: z.number().min(0).max(100),
  resets_at: z.string().nullable(),
});
export const EngineAllowance = z.object({
  windows: z.array(EngineAllowanceWindow).max(6),
  /** When the engine last reported it. */
  at: z.string(),
});
export type EngineAllowance = z.infer<typeof EngineAllowance>;

/** Why an engine cannot answer now, in one word. The card shows the plain reason beside it. */
export const ENGINE_CARD_STATES = [
  'ready',
  'not_installed',
  'needs_node',
  'wrong_version',
  'not_pinned',
  'against_terms',
  'needs_confirmation',
  'signed_out',
  'paused',
] as const;
export const EngineCardState = z.enum(ENGINE_CARD_STATES);
export type EngineCardState = z.infer<typeof EngineCardState>;

/* ---- EH1d: who decides, the engine's own rules, its own models, the fallback ------------------------------- */

/**
 * EH1d (SC9): what decides an engine's actions beside NVX Ancile's gate, for the card's Details. Names and counts
 * only: a rule file is listed by its name, never read; a hook by its event and where it comes from.
 */
export const EngineGuards = z.object({
  /**
   * ancile: the engine hands every action to the gate first ("Ancile decides": Codex under its strictest policy).
   * engine_first: the engine's own rules answer first and only its asks reach the gate; what it runs unasked is
   * checked as it runs.
   */
  decides: z.enum(['ancile', 'engine_first']),
  /** The engine's own allow rules, by file name. */
  rules: z.array(z.string().max(200)).max(50),
  /** The engine's own hooks, as "event (where from)". */
  hooks: z.array(z.string().max(200)).max(50),
  /** The engine's own sandbox, in one plain line; null: not known. */
  sandbox: z.string().max(200).nullable(),
  /** Where the engine keeps its own threads and settings, in one plain line; null: not known. */
  stored_in: z.string().max(300).nullable(),
});
export type EngineGuards = z.infer<typeof EngineGuards>;

/**
 * EH1d (MD3): a model an engine gives through its maker's own tool, listed by the engine itself (Codex's
 * model/list, Copilot's SDK, an ACP session's models). It bills the plan (or key) the engine is signed in with and
 * is kept apart from the same model on an API key. It has no price of its own, so it is never shown as $0.
 */
export const EngineModel = z.object({
  /** The picker's id: `acp/<engine>:<model>`. */
  id: z.string().max(200),
  name: z.string().max(120),
  billing: ModelBilling,
  /** Copilot: premium requests one call costs (the maker's multiplier); absent where the maker has none. */
  multiplier: z.number().nonnegative().nullable().optional(),
  /** The engine's own default. */
  default: z.boolean(),
});
export type EngineModel = z.infer<typeof EngineModel>;

/**
 * EH1f: a runtime an engine's SDK needs, fetched inside NVX Ancile instead of shipped with the installer (Copilot's
 * `@github/copilot-sdk-<platform>`). The card shows its size before anything downloads, and offers Fetch and Remove.
 * Until it is fetched the engine runs over ACP and the card's fallback line says so.
 */
export const EngineRuntime = z.object({
  name: z.string().max(80),
  /** The pinned version. */
  version: z.string().max(40),
  /** absent: not on this computer. unsupported: nothing is published for this platform. */
  state: z.enum(['absent', 'fetching', 'ready', 'failed', 'unsupported']),
  /** Bytes on disk once fetched, from the pin: shown before fetching. Null: unsupported. */
  size_bytes: z.number().int().nonnegative().nullable(),
  /** While fetching: bytes downloaded so far. */
  fetched_bytes: z.number().int().nonnegative().nullable(),
  /** Where it is stored, when ready. */
  path: z.string().max(500).nullable(),
  /** Why it failed or is unsupported, in one plain line. */
  detail: z.string().max(300).nullable(),
});
export type EngineRuntime = z.infer<typeof EngineRuntime>;

/**
 * GH1d: "Use my stored key for this tool". An engine's own program no longer sees a `*_API_KEY` from Core's shell
 * (the child environment is an allow-list), so a key reaches it only when the person chooses one of the keys saved in
 * Settings › API keys for this engine. Off by default. Only the engine's own process gets it, under the one variable
 * its catalogue entry names. The card says which key; it never carries a value, a last four or a length.
 */
const StoredKeyName = z.object({ id: CredentialId, name: z.string().max(80) }).strict();
// Strict, so nothing can be added to it later without a contract change: it has nowhere to carry a value.
export const EngineStoredKey = z
  .object({
    /** The variable the engine reads its key from, as its catalogue entry names it (never a value). */
    env: z.string().max(80),
    /** The stored key the person chose for this engine, as Settings › API keys names it; null: none, the default. */
    chosen: StoredKeyName.nullable(),
    /** The chosen key is no longer saved: nothing is handed to the engine until it is added again or another is chosen. */
    missing: z.boolean(),
    /** The saved keys this engine can use, by name. Empty: none is saved yet (add one in Settings › API keys). */
    choices: z.array(StoredKeyName).max(30),
  })
  .strict();
export type EngineStoredKey = z.infer<typeof EngineStoredKey>;

/**
 * GH1f: an engine that uses several providers (goose, OpenCode) takes any saved key, and the person may choose more than
 * one. Each chosen key reaches that engine's process only, under the variable its maker's docs name for that provider.
 * `choices` are the saved keys the engine has a variable for, each with that variable's name; `chosen` is the person's
 * list in the order they chose it (`missing`: no longer saved, so nothing is handed over for it); `provider` is the
 * variable that tells the program which provider to use, when it needs one (goose: GOOSE_PROVIDER), set from the first
 * chosen key that is still saved. Names only: it has nowhere to carry a value.
 */
const StoredKeyChoice = z
  .object({ id: CredentialId, name: z.string().max(80), env: z.string().max(80) })
  .strict();
const StoredKeyChosen = z
  .object({ id: CredentialId, name: z.string().max(80), env: z.string().max(80), missing: z.boolean() })
  .strict();
export const EngineStoredKeys = z
  .object({
    choices: z.array(StoredKeyChoice).max(40),
    chosen: z.array(StoredKeyChosen).max(40),
    provider: z
      .object({ env: z.string().max(80), value: z.string().max(80), from: CredentialId })
      .strict()
      .nullable(),
  })
  .strict();
export type EngineStoredKeys = z.infer<typeof EngineStoredKeys>;

/**
 * POST /engines/:id/key: choose a stored key for this engine, or null to hand it none (the default). GH1f: `keys` is the
 * list for an engine that uses several providers (an empty list turns it off); an engine with one provider takes at
 * most one. The body names keys by credential id, never a value.
 */
export const SetEngineKeyRequest = z.union([
  z.object({ key: CredentialId.nullable() }).strict(),
  z.object({ keys: z.array(CredentialId).max(40) }).strict(),
]);
export type SetEngineKeyRequest = z.infer<typeof SetEngineKeyRequest>;

/** GET /engines/cards: one engine as Settings › Models › Engines shows it. */
export const EngineCard = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/),
  name: z.string(),
  maker: z.string(),
  transport: EngineTransport,
  /** The version Ancile has tested the protocol against; null: none yet, so the engine does not run. */
  version_pin: z.string().nullable(),
  installed: z.boolean(),
  installed_version: z.string().nullable(),
  /** The Node the engine's package says it needs (its `engines.node`), when it runs on Node; null otherwise. */
  requires_node: z.string().nullable(),
  install: EngineInstall,
  sign_in: EngineSignIn,
  terms: EngineTerms,
  capabilities: EngineCapabilityRecord,
  state: EngineCardState,
  /** Why it cannot answer, in words; null when it can. */
  reason: z.string().nullable(),
  /** The model id that chooses this engine in the model chip. */
  model_id: z.string(),
  /** EH1b: a sign-in running in a terminal tab now, if one is. */
  signing_in: EngineSignInSession.nullable().optional(),
  /** EH1b: how the last sign-in in a terminal ended, this run of Core. */
  last_sign_in: EngineSignInSession.nullable().optional(),
  /** EH1b: turns this engine answered through NVX Ancile (its own count, from the run ledger). */
  usage: EngineUsageCount.nullable().optional(),
  /** EH1b: the plan's allowance as the engine itself reports it; null when it reports none. */
  allowance: EngineAllowance.nullable().optional(),
  /** EH1d: who decides, and the engine's own rules and hooks (names and counts); null: not read yet. */
  guards: EngineGuards.nullable().optional(),
  /** EH1d: the models the engine itself lists, each billed as the engine is signed in. */
  models: z.array(EngineModel).max(60).optional(),
  /** EH1d: the engine runs through its fallback (Codex's codex-acp bridge, Copilot over ACP), in one plain line. */
  fallback: z.string().max(300).nullable().optional(),
  /**
   * EH1f: MCP servers the engine still has switched on after NVX Ancile switched the others off (Codex, from its
   * own status report), by name. The card lists them with what to do: turn them off in the engine's settings.
   */
  left_on: z.array(z.string().max(120)).max(50).optional(),
  /**
   * EH1f: what the engine does with NVX Ancile's MCP offer when it is not the whole story, in one plain line
   * (an engine that takes no server list, or keeps its own servers too); null or absent: nothing to say.
   */
  mcp_note: z.string().max(300).nullable().optional(),
  /** EH1f: the runtime the engine's SDK needs, fetched inside NVX Ancile; absent for an engine with none. */
  runtime: EngineRuntime.nullable().optional(),
  /** GH1d: the stored key this engine can be given; null or absent: it takes none from NVX Ancile. */
  stored_key: EngineStoredKey.nullable().optional(),
  /** GH1f: the stored keys an engine that uses several providers can be given; null or absent: it takes none this way. */
  stored_keys: EngineStoredKeys.nullable().optional(),
});
export type EngineCard = z.infer<typeof EngineCard>;

export const EngineCardList = z.object({ items: z.array(EngineCard) });
export type EngineCardList = z.infer<typeof EngineCardList>;

/** POST /engines/:id/terms: "Use anyway" after the warning, or the one-time confirmation. */
export const AcceptEngineTermsRequest = z.object({ accept: z.literal(true) }).strict();
export type AcceptEngineTermsRequest = z.infer<typeof AcceptEngineTermsRequest>;

/** POST /engines/:id/sign-in: the engine's own sign-in, started by Ancile and finished by the engine. */
export const EngineSignInResult = z.object({
  /**
   * done: the engine reports signed in. terminal: the engine wants a terminal; run `command` (no terminal here).
   * started: it opened a window of its own. in_terminal (EH1b): it is running in the terminal tab `terminal_id`.
   */
  status: z.enum(['done', 'terminal', 'started', 'in_terminal', 'browser', 'device_code']),
  command: z.string().nullable(),
  note: z.string(),
  /** EH1b: the terminal tab the sign-in runs in (status in_terminal). */
  terminal_id: z.string().nullable().optional(),
  /**
   * EH1d: browser: the engine's own sign-in page to open (Codex keeps the tokens through its own callback).
   * device_code: the page to open on any device, with `code` to enter there. Never a token.
   */
  url: z.string().max(2000).nullable().optional(),
  /** EH1d: the one-time code to enter on that page (device_code). */
  code: z.string().max(40).nullable().optional(),
});
export type EngineSignInResult = z.infer<typeof EngineSignInResult>;

/* ---- EH1b: sign-in in the terminal, usage counts, allowances, hand-over ----------------------- */

/** GET /engines/:id/sign-in: where the sign-in in the terminal stands, and the card after it. */
export const EngineSignInStatus = z.object({
  session: EngineSignInSession.nullable(),
  card: EngineCard,
});
export type EngineSignInStatus = z.infer<typeof EngineSignInStatus>;

/**
 * provenance.handover on the first answer after a switch of engine mid-thread: who answered before, and
 * what the new engine was handed. Counts only; the handed text itself is never stored again.
 */
export const EngineHandover = z.object({
  /** The model id of the answer before (an engine, Claude Code or a gateway model). */
  from: z.string(),
  /** Its name, for the seam ("DeepSeek Harness"). */
  from_name: z.string(),
  turns: z.number().int().nonnegative(),
  sources: z.number().int().nonnegative(),
  /** The summary level handed over (HO1), or null when the thread had none. */
  summary: z.string().nullable(),
  /** Questions asked before the switch are not carried over: the new engine is asked again. */
  asks_again: z.literal(true),
  /** CC5: the handoff pack the new engine started from, when one could be written (the seam says when). */
  pack: z.object({ id: z.string(), written_at: z.string() }).optional(),
});
export type EngineHandover = z.infer<typeof EngineHandover>;

/**
 * ThreadSettings.acp_session: the engine session a thread last used, so a new process can load it
 * (`session/load`) when the engine declares it can. Ids and a folder only.
 */
export const AcpSessionBinding = z.object({
  engine_id: z.string(),
  session_id: z.string().max(300),
  cwd: z.string(),
  /** The answer that session last wrote: loading it is right only while the thread still ends there. */
  last_message_id: z.string().nullable(),
});
export type AcpSessionBinding = z.infer<typeof AcpSessionBinding>;

/** POST /engines/:id/install: install at the pinned version by the maker's own method. */
export const EngineInstallResult = z.object({
  installed_version: z.string().nullable(),
  note: z.string(),
});
export type EngineInstallResult = z.infer<typeof EngineInstallResult>;
