/**
 * ------------------------------------------------------------------
 *  Title    |  The shared MCP pool
 *  Ref      |  EH1e · docs/plugins.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One shape for the servers found in other apps (Codex,
 *           |  GitHub Copilot, Cursor), the import of one into NVX
 *           |  Ancile's own MCP host and the advisory check of an npx
 *           |  or uvx package.
 *  How      |  Detection answers with names and the NAMES of values
 *           |  that look secret, never a value. An import needs
 *           |  `consent` before any secret moves into the encrypted
 *           |  store. The advisory result is a fact about a package at
 *           |  a time; it warns, it never blocks.
 *  Note     |  The floor on environment names is in mcp-env.ts.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { McpAdvisoryView, McpServerName } from './mcp';

export { hijackReason, isHijackingEnvName } from './mcp-env';

/* ---- The advisory check -------------------------------------------------------------- */

export const McpAdvisoryState = z.enum([
  /** Looked up and nothing was reported. */
  'clear',
  /** At least one advisory names this package (a malware report, or a vulnerability). */
  'warning',
  /** The source did not answer (or the package could not be read): said so, not guessed. */
  'not_checked',
]);
export type McpAdvisoryState = z.infer<typeof McpAdvisoryState>;

export const McpAdvisoryItem = z.object({
  id: z.string(),
  summary: z.string(),
  /** A malware report (an OpenSSF MAL id) rather than a vulnerability. */
  malware: z.boolean(),
});
export type McpAdvisoryItem = z.infer<typeof McpAdvisoryItem>;

/** What the advisory check found for the package a server starts with npx or uvx. */
export const McpAdvisory = McpAdvisoryView;
export type McpAdvisory = McpAdvisoryView;

/* ---- Servers found in other apps -------------------------------------------------------- */

/** The apps whose MCP lists NVX Ancile can read. Claude Code has its own list (claudecode/mcp-list.ts). */
export const McpOtherApp = z.enum(['codex', 'copilot', 'cursor']);
export type McpOtherApp = z.infer<typeof McpOtherApp>;

export const DetectedMcpServer = z.object({
  app: McpOtherApp,
  name: z.string(),
  /** The app's own report (status), its user config file, a project's config file, or a plugin. */
  from: z.enum(['status', 'user', 'project', 'plugin', 'builtin']),
  transport: z.enum(['stdio', 'http', 'sse']).nullable(),
  /** What the app said about it (connected, failed, needs sign-in), or null from a file. */
  status: z.string().nullable(),
  tools: z.number().int().nonnegative().nullable(),
  /** Only the names of values that look secret (environment names, header names), never a value. */
  secret_keys: z.array(z.string()),
  /** NVX Ancile already has a server by this name copied from it. */
  imported: z.boolean(),
  /** A plugin's or the app's built-in server cannot be copied. */
  copyable: z.boolean(),
  /** Why it cannot be copied, or a caveat; null when there is none. */
  note: z.string().nullable(),
});
export type DetectedMcpServer = z.infer<typeof DetectedMcpServer>;

export const McpDetection = z.object({
  app: McpOtherApp,
  /** The app is installed (its command or its config was found). */
  found: z.boolean(),
  /** `status`: the app's own report was used first. `config`: names from its files only. null: nothing read. */
  via: z.enum(['status', 'config']).nullable(),
  servers: z.array(DetectedMcpServer),
  /** Plain words about what could not be read, or null. */
  note: z.string().nullable(),
});
export type McpDetection = z.infer<typeof McpDetection>;

/** GET /mcp/detected */
export const McpDetectionList = z.object({ items: z.array(McpDetection) });
export type McpDetectionList = z.infer<typeof McpDetectionList>;

/** What importing a detected server would copy. Secret values are never in it. */
export const McpImportPreview = z.object({
  app: McpOtherApp,
  name: z.string(),
  ancile_name: z.string(),
  transport: z.enum(['stdio', 'http', 'sse']),
  command: z.string().nullable(),
  args: z.array(z.string()),
  url: z.string().nullable(),
  plain: z.record(z.string(), z.string()),
  /** Names of values that would move into the encrypted store. */
  secret_keys: z.array(z.string()),
  existing: z.enum(['none', 'same', 'different']),
  /** A name the floor refuses, with the reason (the import cannot go ahead). */
  refused: z.array(z.object({ name: z.string(), reason: z.string() })),
});
export type McpImportPreview = z.infer<typeof McpImportPreview>;

/**
 * POST /mcp/detected/:app/:name/import. `consent` must be true when the preview lists any secret key:
 * the person agreed to move those values into NVX Ancile's encrypted store.
 */
export const ImportDetectedMcpRequest = z
  .object({
    ancile_name: McpServerName.optional(),
    consent: z.boolean().default(false),
    update: z.boolean().default(false),
  })
  .strict();
export type ImportDetectedMcpRequest = z.infer<typeof ImportDetectedMcpRequest>;

/* ---- What an engine is offered ------------------------------------------------------------ */

/** The engines the pool is offered to (Claude Code is the first; the others speak ACP or Codex's protocol). */
export const McpOfferEngine = z.string().min(1).max(64);

/** A server an engine still has on after the offer: its calls are refused. */
export const McpOfferLeak = z.object({
  engine: z.string(),
  thread_id: z.string(),
  server: z.string(),
});
export type McpOfferLeak = z.infer<typeof McpOfferLeak>;
