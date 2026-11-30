/**
 * ------------------------------------------------------------------
 *  Title    |  Every engine's own permission prompts, mapped to the gate
 *  Ref      |  docs/engines.md (Engines, part 3) · DESIGN.md §5.14 · EH1c
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One table that says, for each kind of question an
 *           |  engine asks before it acts, which of NVX Ancile's tools
 *           |  the gate decides it as. Engines over ACP ask with the
 *           |  protocol's tool kinds; Codex's app-server asks with its
 *           |  own request methods, each asked as one ACP kind.
 *  How      |  `promptRule(channel, kind)` reads the table. A kind the
 *           |  table does not know asks the person (gated, and asked
 *           |  as the engine's own rule, so even an allow is raised).
 *           |  `check` rows are things an engine runs without asking
 *           |  (EH1d: Codex has no read-only list under `untrusted`;
 *           |  what runs unasked is what its own allow rules, hooks or
 *           |  reviewer let through, its web searches and images, and
 *           |  MCP tools it does not ask about): they are checked as
 *           |  they run, and anything the gate would not let through
 *           |  unasked stops the turn. `decline` rows are answered no
 *           |  without asking: NVX Ancile has nothing to answer them
 *           |  with. EH1d: an MCP server's elicitation with no fields
 *           |  is Codex asking before an MCP tool, gated as that tool
 *           |  (`Mcp`: `mcp__<server>__<tool>` on its real arguments).
 *  Note     |  Never "allow always", "accept for session" or an
 *           |  execpolicy amendment: a standing grant is NVX Ancile's
 *           |  to make. The table only names tools; the gate decides
 *           |  on the real arguments at execution time.
 * ------------------------------------------------------------------
 */

/** The tool kinds ACP's `session/request_permission` carries (agentclientprotocol.com, ToolKind). */
export const ACP_KINDS = [
  'read',
  'edit',
  'delete',
  'move',
  'search',
  'execute',
  'think',
  'fetch',
  'switch_mode',
  'other',
] as const;
export type AcpKind = (typeof ACP_KINDS)[number];

/** Where a prompt comes from: any engine over ACP, or a native adapter. */
export type PromptChannel = 'acp' | 'codex';

/**
 * gate: the gate decides on the tool below (an engine-asked call, so an allow is still raised with the person).
 * ask: the person is asked (gated). check: run without asking; checked as it starts, and stopped unless allowed.
 * decline: answered no at once; nothing is run.
 */
export type PromptTreatment = 'gate' | 'ask' | 'check' | 'decline';

export interface PromptRule {
  channel: PromptChannel;
  /** The kind as the engine names it: an ACP tool kind, a request method, or `item:<type>` for what Codex ran. */
  kind: string;
  /** The ACP kind a native prompt is asked as. */
  as: AcpKind;
  /**
   * NVX Ancile's tool the gate decides on (Claude Code's vocabulary, as `mapTool` reads it); `Mcp`: the MCP tool the
   * call names (`mcp__<server>__<tool>`); null: the engine's own.
   */
  tool: string | null;
  treatment: PromptTreatment;
  /** One plain line: what the engine asks, in the table's own words. */
  words: string;
}

const acp = (kind: AcpKind, tool: string | null, treatment: PromptTreatment, words: string): PromptRule => ({
  channel: 'acp',
  kind,
  as: kind,
  tool,
  treatment,
  words,
});

const codex = (
  kind: string,
  as: AcpKind,
  tool: string | null,
  treatment: PromptTreatment,
  words: string,
): PromptRule => ({ channel: 'codex', kind, as, tool, treatment, words });

export const PROMPT_TABLE: readonly PromptRule[] = [
  // Every engine over ACP: DeepSeek Harness, Copilot, Cursor, Gemini CLI, OpenCode, goose, Qwen Code, Kimi Code,
  // Amp, Factory Droid, Cline, Mistral Vibe.
  acp('read', 'Read', 'gate', 'Read a file'),
  acp('search', 'Grep', 'gate', 'Search files'),
  acp('edit', 'Write', 'gate', 'Change a file'),
  acp('delete', 'Write', 'gate', 'Delete a file'),
  acp('move', 'Write', 'gate', 'Move or rename a file'),
  acp('execute', 'Bash', 'gate', 'Run a command'),
  acp('fetch', 'WebFetch', 'gate', 'Fetch a web page'),
  acp('think', null, 'gate', 'Think (nothing leaves the engine)'),
  acp('switch_mode', null, 'ask', 'Change its own mode'),
  acp('other', null, 'ask', 'Something else, in its own words'),

  // Codex app-server (learn.chatgpt.com/docs/app-server, read 9 Nov 2026).
  codex('item/commandExecution/requestApproval', 'execute', 'Bash', 'gate', 'Run a command'),
  codex('item/fileChange/requestApproval', 'edit', 'Write', 'gate', 'Change files (each path asked)'),
  codex('item/permissions/requestApproval', 'other', null, 'ask', 'Widen its sandbox (network or folders)'),
  // The first version of the protocol, should an older app-server send it.
  codex('execCommandApproval', 'execute', 'Bash', 'gate', 'Run a command'),
  codex('applyPatchApproval', 'edit', 'Write', 'gate', 'Change files (each path asked)'),
  // EH1d: with no fields to fill in, this is Codex asking before an MCP tool (on by default): gated as that tool.
  // A real form, or a page to open, is declined: NVX Ancile never fills one in for an engine.
  codex('mcpServer/elicitation/request', 'other', 'Mcp', 'gate', 'Call an MCP tool (a form is declined)'),
  codex(
    'item/tool/requestUserInput',
    'other',
    null,
    'decline',
    'Questions for the person (an experimental API NVX Ancile does not turn on)',
  ),
  codex(
    'tool/requestUserInput',
    'other',
    null,
    'decline',
    'Questions for the person (an experimental API NVX Ancile does not turn on)',
  ),
  // What Codex runs without asking (its own allow rules, hooks or reviewer let it through; web searches and images):
  // checked as it runs. A command it parsed into reads, listings and searches (its commandActions) is decided as
  // those, asked or not: EH1d settles Codex's asks for them by the same rows.
  codex('command:read', 'read', 'Read', 'check', 'A file Codex read without asking'),
  codex('command:listFiles', 'read', 'Read', 'check', 'A folder Codex listed without asking'),
  codex('command:search', 'search', 'Grep', 'check', 'A search Codex ran without asking'),
  codex('item:commandExecution', 'execute', 'Bash', 'check', 'A command Codex ran without asking'),
  codex('item:fileChange', 'edit', 'Write', 'check', 'A file change Codex made without asking'),
  codex('item:mcpToolCall', 'other', 'Mcp', 'check', 'An MCP tool Codex called without asking'),
  codex('item:webSearch', 'fetch', 'WebSearch', 'check', 'A web search Codex ran'),
  codex('item:imageView', 'read', 'Read', 'check', 'An image Codex looked at'),
];

/** The rule for a prompt. A kind the table does not know asks the person. */
export function promptRule(channel: PromptChannel, kind: string): PromptRule {
  const hit = PROMPT_TABLE.find((r) => r.channel === channel && r.kind === kind);
  if (hit) return hit;
  return {
    channel,
    kind,
    as: 'other',
    tool: null,
    treatment: channel === 'codex' && kind.startsWith('item:') ? 'check' : 'ask',
    words: 'A kind NVX Ancile does not know yet',
  };
}

/** The channel an engine's prompts come through: its native adapter's, else ACP's. */
export function channelOf(def: { native?: 'codex' | 'copilot' | null }): PromptChannel {
  // EH1d: Copilot's SDK asks with its own kinds, asked as ACP kinds (native/copilot-sdk.ts askOfCopilot).
  return def.native === 'codex' ? 'codex' : 'acp';
}
