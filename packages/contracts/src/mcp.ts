/**
 * ------------------------------------------------------------------
 *  Title    |  MCP servers NVX Ancile uses
 *  Ref      |  docs/plugins.md · DESIGN.md (tools and permissions)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One shape for the servers Core connects to as an MCP
 *           |  host: what the UI lists, what it sends to add or change
 *           |  one, and the per-tool settings people can override.
 *  How      |  Servers added in the app live in core.mcp_servers; their
 *           |  secret values go to the encrypted secret store and come
 *           |  back only as `set: true`. Servers in config/mcp.yaml are
 *           |  listed too, read-only (source "file").
 *  Note     |  A secret is an env var (stdio) or a request header (http,
 *           |  sse). "sse" is the older server-sent-events transport some
 *           |  remote servers still use; it takes the same fields as http.
 *           |  Leaving a secret's value out on update keeps the stored one.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { Tier } from './events';
import { hijackReason, isHijackingEnvName } from './mcp-env';

/** Lower-case, used in tool names (`<server>__<tool>`) and resources (`mcp:<server>/<tool>`). */
export const McpServerName = z
  .string()
  .trim()
  .regex(
    /^[a-z0-9][a-z0-9_-]{0,39}$/,
    'Use 1 to 40 lower-case letters, digits, - or _, starting with a letter or digit.',
  );

const EnvKey = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/, 'Not a valid environment variable name.')
  .superRefine((k, ctx) => {
    if (isHijackingEnvName(k)) ctx.addIssue({ code: 'custom', message: hijackReason(k) });
  });
const HeaderKey = z.string().regex(/^[A-Za-z0-9-]{1,128}$/, 'Not a valid header name.');

/** A secret as sent: `value` absent keeps what is stored (update only). */
export const McpSecretInput = z
  .object({ key: z.string().min(1).max(128), value: z.string().min(1).max(8_000).optional() })
  .strict();
export type McpSecretInput = z.infer<typeof McpSecretInput>;

/** A secret as shown: never its value. */
export const McpSecretView = z.object({ key: z.string(), set: z.boolean() });
export type McpSecretView = z.infer<typeof McpSecretView>;

const stdioFields = {
  transport: z.literal('stdio'),
  command: z.string().trim().min(1).max(500),
  args: z.array(z.string().max(2_000)).max(64).default([]),
  /** Plain (non-secret) environment, e.g. LOG_LEVEL. */
  env: z.record(EnvKey, z.string().max(4_000)).default({}),
  /** Secret environment variables, stored encrypted. */
  secrets: z
    .array(McpSecretInput.extend({ key: EnvKey }))
    .max(32)
    .default([]),
};
const webFields = <T extends 'http' | 'sse'>(transport: T) => ({
  transport: z.literal(transport),
  url: z
    .string()
    .trim()
    .url()
    .refine((u) => /^https?:\/\//.test(u), 'Use an http or https address.'),
  /** Plain request headers. */
  headers: z.record(HeaderKey, z.string().max(4_000)).default({}),
  /** Secret request headers, e.g. Authorization: Bearer …, stored encrypted. */
  secrets: z
    .array(McpSecretInput.extend({ key: HeaderKey }))
    .max(32)
    .default([]),
});
const httpFields = webFields('http');
const sseFields = webFields('sse');

export const CreateMcpServerRequest = z.discriminatedUnion('transport', [
  z.object({ name: McpServerName, enabled: z.boolean().default(true), ...stdioFields }).strict(),
  z.object({ name: McpServerName, enabled: z.boolean().default(true), ...httpFields }).strict(),
  z.object({ name: McpServerName, enabled: z.boolean().default(true), ...sseFields }).strict(),
]);
export type CreateMcpServerRequest = z.infer<typeof CreateMcpServerRequest>;

/**
 * PATCH /mcp/servers/:id. The transport cannot change (remove and add
 * again). `secrets`, when sent, is the whole list: keys left out are
 * deleted, keys without a value keep the stored one.
 */
export const UpdateMcpServerRequest = z
  .object({
    name: McpServerName,
    enabled: z.boolean(),
    command: stdioFields.command,
    args: stdioFields.args.unwrap(),
    env: stdioFields.env.unwrap(),
    url: httpFields.url,
    headers: httpFields.headers.unwrap(),
    secrets: z.array(McpSecretInput).max(32),
  })
  .partial()
  .strict();
export type UpdateMcpServerRequest = z.infer<typeof UpdateMcpServerRequest>;

/** PATCH /mcp/servers/:id/tools/:tool. `tier: null` goes back to the server's own hint. */
export const UpdateMcpToolRequest = z
  .object({ tier: Tier.nullable(), disabled: z.boolean() })
  .partial()
  .strict();
export type UpdateMcpToolRequest = z.infer<typeof UpdateMcpToolRequest>;

export const McpServerStatus = z.enum(['connecting', 'connected', 'error', 'disabled']);
export type McpServerStatus = z.infer<typeof McpServerStatus>;

export const McpToolView = z.object({
  /** The tool's name on its server. */
  name: z.string(),
  /** The name the assistant sees (`<server>__<tool>`). */
  id: z.string(),
  description: z.string(),
  /** What applies now, after any override. */
  tier: Tier,
  /** What the server's own hints (or SDK metadata) give. */
  default_tier: Tier,
  /** True when someone set the tier here. */
  overridden: z.boolean(),
  disabled: z.boolean(),
  destructive: z.boolean(),
  read_only: z.boolean(),
  /** Added or changed since the server was approved: refused until you approve its new list. */
  held: z.boolean().optional(),
});
export type McpToolView = z.infer<typeof McpToolView>;

/**
 * Who runs the server: NVX Ancile's own MCP host, or Claude Code (its
 * servers, seen from a live session).
 */
export const McpToolOrigin = z.enum(['host', 'claude_code']);
export type McpToolOrigin = z.infer<typeof McpToolOrigin>;

/** Tool names that came, went or changed since the list was approved. */
export const McpToolDiff = z.object({
  added: z.array(z.string()),
  removed: z.array(z.string()),
  changed: z.array(z.string()),
});
export type McpToolDiff = z.infer<typeof McpToolDiff>;

/**
 * The tool list a server was approved with, and whether it still offers that
 * list. A server's list is fingerprinted when it is first added (SHA-256 over
 * canonical JSON of each tool's name, description and input schema). Any
 * change after that ("changed") refuses its new and changed tools until you
 * approve the new list once.
 */
export const McpToolApproval = z.object({
  /** `<origin>:<server name>`. */
  key: z.string(),
  origin: McpToolOrigin,
  server: z.string(),
  state: z.enum(['approved', 'changed']),
  approved_fingerprint: z.string(),
  /** What the server offers now; equal to approved_fingerprint while approved. */
  current_fingerprint: z.string(),
  approved_at: z.string(),
  changed_at: z.string().nullable(),
  /** Against the approved list; null while approved. */
  diff: McpToolDiff.nullable(),
  /**
   * `full`: names, descriptions and input schemas. `names`: Claude Code
   * reports its servers' tool names only, so only those are compared.
   */
  coverage: z.enum(['full', 'names']),
});
export type McpToolApproval = z.infer<typeof McpToolApproval>;

/**
 * POST /mcp/approvals/:key/approve. The fingerprint you were shown: if the
 * server changed again since, nothing is approved (mcp.tools_changed_again).
 */
export const ApproveMcpToolsRequest = z.object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
export type ApproveMcpToolsRequest = z.infer<typeof ApproveMcpToolsRequest>;

/** The advisory check's result as the list shows it (the full shape is McpAdvisory in mcp-pool.ts). */
export const McpAdvisoryView = z.object({
  state: z.enum(['clear', 'warning', 'not_checked']),
  package: z.string(),
  ecosystem: z.enum(['npm', 'PyPI']),
  source: z.string().nullable(),
  items: z.array(z.object({ id: z.string(), summary: z.string(), malware: z.boolean() })),
  checked_at: z.string(),
  note: z.string().nullable(),
});
export type McpAdvisoryView = z.infer<typeof McpAdvisoryView>;

export const McpServerView = z.object({
  id: z.string(),
  name: z.string(),
  transport: z.enum(['stdio', 'http', 'sse']),
  /** "app": added here, editable. "file": config/mcp.yaml, read-only here. */
  source: z.enum(['app', 'file']),
  enabled: z.boolean(),
  command: z.string().nullable(),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  url: z.string().nullable(),
  headers: z.record(z.string(), z.string()),
  secrets: z.array(McpSecretView),
  status: McpServerStatus,
  /** What went wrong, in words, when status is "error". */
  last_error: z.string().nullable(),
  connected_at: z.string().nullable(),
  /** Tools the server offers, with the settings that apply. Empty until connected. */
  tools: z.array(McpToolView),
  /** Its approved tool list, once it has connected. Optional for older Cores. */
  approval: McpToolApproval.nullable().optional(),
  /** EH1e: when a tool of this server last ran (a model or engine used it), or null. Optional for older Cores. */
  last_used_at: z.string().nullable().optional(),
  /** EH1e: the advisory check of the package an npx or uvx server starts, or null when it has none. */
  advisory: McpAdvisoryView.nullable().optional(),
});
export type McpServerView = z.infer<typeof McpServerView>;

/* ---- Presets: the "Add server" catalogue -------------------------------------- */

/** What a preset needs installed to run: Node (npx) or Python (uvx); remote ones need nothing. */
export const McpRuntime = z.enum(['node', 'python']);
export type McpRuntime = z.infer<typeof McpRuntime>;

/** One thing a person fills in for a preset. A `secret` one is stored encrypted and never shown again. */
export const McpPresetField = z.object({
  key: z.string(),
  label: z.string(),
  help: z.string(),
  placeholder: z.string(),
  required: z.boolean(),
  secret: z.boolean(),
  /** Where it goes: one or more command arguments, an environment variable, or a request header. */
  target: z.enum(['args', 'env', 'header']),
});
export type McpPresetField = z.infer<typeof McpPresetField>;

export const McpPreset = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  transport: z.enum(['stdio', 'http', 'sse']),
  runtime: McpRuntime.nullable(),
  fields: z.array(McpPresetField),
  docs_url: z.string().nullable(),
  /** The runtime it needs is on this machine (always true for a remote server). */
  available: z.boolean(),
  /** Plain words for what is missing, with the fix, when it is not available. */
  missing: z.string().nullable(),
  /** A server with this preset's name is already set up. */
  added: z.boolean(),
});
export type McpPreset = z.infer<typeof McpPreset>;

/** POST /mcp/presets/:id/add. `fields` is keyed by the preset's field keys. */
export const AddMcpPresetRequest = z
  .object({
    fields: z.record(z.string(), z.string().max(8_000)).default({}),
    name: McpServerName.optional(),
  })
  .strict();
export type AddMcpPresetRequest = z.infer<typeof AddMcpPresetRequest>;

/* ---- Claude Code's servers: use in NVX Ancile, add, remove ---------------------- */

export const ClaudeCodeMcpScope = z.enum(['user', 'project', 'local']);
export type ClaudeCodeMcpScope = z.infer<typeof ClaudeCodeMcpScope>;

/** Claude Code's server names: letters, digits, dot, dash and underscore. */
export const ClaudeCodeMcpName = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/,
    'Use 1 to 64 letters, digits, . - or _, starting with a letter or digit.',
  );

/**
 * POST /claude-code/mcp-servers: add (or, with `replace`, change) a server in
 * Claude Code itself, through its own `claude mcp` command. Secret values
 * are handed to Claude Code once and never kept or shown by NVX Ancile.
 */
export const AddClaudeCodeMcpServerRequest = z.discriminatedUnion('transport', [
  z
    .object({
      name: ClaudeCodeMcpName,
      scope: ClaudeCodeMcpScope.default('user'),
      transport: z.literal('stdio'),
      command: stdioFields.command,
      args: stdioFields.args,
      env: stdioFields.env,
      secrets: stdioFields.secrets,
      replace: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      name: ClaudeCodeMcpName,
      scope: ClaudeCodeMcpScope.default('user'),
      transport: z.enum(['http', 'sse']),
      url: httpFields.url,
      headers: httpFields.headers,
      secrets: httpFields.secrets,
      replace: z.boolean().default(false),
    })
    .strict(),
]);
export type AddClaudeCodeMcpServerRequest = z.infer<typeof AddClaudeCodeMcpServerRequest>;

/** What "Use in NVX Ancile" would copy from a Claude Code server. Secret values are never in it. */
export const ClaudeCodeMcpUsePreview = z.object({
  name: z.string(),
  /** The name it would have here. */
  ancile_name: z.string(),
  transport: z.enum(['stdio', 'http', 'sse']),
  command: z.string().nullable(),
  args: z.array(z.string()),
  url: z.string().nullable(),
  /** Plain environment or headers, copied as they are. */
  plain: z.record(z.string(), z.string()),
  /** Names of values that move into the encrypted store. */
  secret_keys: z.array(z.string()),
  /** `${VAR}` references that have no value here: type them to continue. */
  unresolved: z.array(z.string()),
  /** Already in NVX Ancile with the same settings, or with other settings under the same name. */
  existing: z.enum(['none', 'same', 'different']),
  /** Claude Code's settings differ from what was copied last time. */
  changed_since_copy: z.boolean(),
});
export type ClaudeCodeMcpUsePreview = z.infer<typeof ClaudeCodeMcpUsePreview>;

/** POST /claude-code/mcp-servers/:name/use. `values` fills what `unresolved` named. */
export const UseClaudeCodeMcpRequest = z
  .object({
    ancile_name: McpServerName.optional(),
    values: z.record(z.string(), z.string().max(8_000)).default({}),
    /** Copy again over an earlier copy whose settings have changed. */
    update: z.boolean().default(false),
  })
  .strict();
export type UseClaudeCodeMcpRequest = z.infer<typeof UseClaudeCodeMcpRequest>;

/* ---- Tools on demand (MC4, TD1) ----------------------------------------------------- */

/** One connector (an MCP server or a plugin) in the tools panel. */
export const ToolDemandConnector = z.object({
  id: z.string(),
  kind: z.enum(['mcp', 'plugin']),
  tools: z.number().int().nonnegative(),
  /** The one-line description the model reads: the person's, or one made from the tools' names. */
  line: z.string(),
  edited: z.boolean(),
  pinned: z.boolean(),
  /** always: offered on every turn. on_demand: found with find_tools. */
  mode: z.enum(['always', 'on_demand']),
});
export type ToolDemandConnector = z.infer<typeof ToolDemandConnector>;

/** GET /mcp/demand: whether connector tools are found on demand now, and the person's choices. */
export const ToolDemandView = z.object({
  /** True when connector tools are found on demand this moment. */
  active: z.boolean(),
  reason: z.enum(['over_count', 'over_budget']).nullable(),
  cap: z.number().int(),
  budget_bytes: z.number().int(),
  max_loaded: z.number().int(),
  default_max_loaded: z.number().int(),
  default_cap: z.number().int(),
  default_budget_bytes: z.number().int(),
  connector_tools: z.number().int().nonnegative(),
  connector_bytes: z.number().int().nonnegative(),
  always_on_tools: z.number().int().nonnegative(),
  connectors: z.array(ToolDemandConnector),
});
export type ToolDemandView = z.infer<typeof ToolDemandView>;

/** PUT /mcp/demand. Every field is optional; `index` lines set to null (or empty) go back to the made ones. */
export const UpdateToolDemandRequest = z
  .object({
    cap: z.number().int().min(1).max(500).optional(),
    budget_bytes: z.number().int().min(1_000).max(2_000_000).optional(),
    max_loaded: z.number().int().min(1).max(500).optional(),
    pinned: z.array(z.string().min(1).max(80)).max(200).optional(),
    index: z.record(z.string().min(1).max(80), z.string().max(400).nullable()).optional(),
  })
  .strict();
export type UpdateToolDemandRequest = z.infer<typeof UpdateToolDemandRequest>;
