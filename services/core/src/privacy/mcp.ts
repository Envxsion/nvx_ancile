/**
 * ------------------------------------------------------------------
 *  Title    |  Remote MCP servers in private notebooks
 *  Ref      |  PF1 (spec PF1) · docs/privacy.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A tool server that does not run on this computer gets
 *           |  the details of every call. Inside a private notebook
 *           |  that is off unless the person allowed that one server
 *           |  for that one notebook.
 *  How      |  PrivateMcp keeps the allowed servers per notebook (the
 *           |  `privacy.mcp_allow` setting) and answers one question,
 *           |  `check(server, notebookId)`, which the permission gate
 *           |  asks for every mcp.* call from a private scope. A server
 *           |  on this computer (a command it starts, or a loopback
 *           |  address) always passes. A server Core does not know is
 *           |  treated as remote. Changing the list is the paired
 *           |  browser's alone (PUT /privacy/mcp/:notebookId).
 *  Note     |  A thread that left a private notebook has no notebook to
 *           |  allow a server for, so it never reaches a remote server.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';
import type { SettingsStore } from '../settings';

/** core.settings key: notebook id → the remote servers allowed in it. */
export const PRIVATE_MCP_SETTING = 'privacy.mcp_allow';

/** A server's connection, as much as the answer needs. */
export interface McpReach {
  transport: 'stdio' | 'http' | 'sse';
  url?: string | null;
}

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\]|::1)$/i;

/** Is this server away from this computer? Only a command it starts or a loopback address is on it. */
export function runsElsewhere(spec: McpReach | undefined): boolean {
  if (!spec) return true;
  if (spec.transport === 'stdio') return false;
  try {
    const host = new URL(spec.url ?? '').hostname.toLowerCase().replace(/\.$/, '');
    return !(LOOPBACK.test(host) || host.endsWith('.localhost'));
  } catch {
    return true;
  }
}

export type PrivateMcpCheck = { ok: true } | { ok: false; code: string; reason: string };

export interface PrivateMcpDeps {
  settings: Pick<SettingsStore, 'get' | 'set'>;
  /** The connection of a server by name (McpManager.specOf). Undefined: not known. */
  specOf: (server: string) => McpReach | undefined;
}

export class PrivateMcp {
  constructor(private readonly deps: PrivateMcpDeps) {}

  private async all(): Promise<Record<string, string[]>> {
    const saved = await this.deps.settings.get<Record<string, unknown>>(PRIVATE_MCP_SETTING);
    const out: Record<string, string[]> = {};
    for (const [id, v] of Object.entries(saved ?? {}))
      if (Array.isArray(v)) out[id] = v.filter((s): s is string => typeof s === 'string');
    return out;
  }

  /** The remote servers allowed in this notebook, by name. */
  async allowed(notebookId: string): Promise<string[]> {
    return (await this.all())[notebookId] ?? [];
  }

  /** Replace the notebook's list. Names are kept as they are; one that matches no server is harmless. */
  async set(notebookId: string, servers: readonly string[]): Promise<string[]> {
    const all = await this.all();
    const next = [...new Set(servers)].sort();
    if (next.length > 0) all[notebookId] = next;
    else delete all[notebookId];
    await this.deps.settings.set(PRIVATE_MCP_SETTING, all);
    return next;
  }

  /** Forget a deleted notebook's list. */
  async forget(notebookId: string): Promise<void> {
    const all = await this.all();
    if (!(notebookId in all)) return;
    delete all[notebookId];
    await this.deps.settings.set(PRIVATE_MCP_SETTING, all);
  }

  /** May a call to `server` run for a private notebook (or thread, `notebookId` null)? */
  async check(server: string, notebookId: string | null | undefined): Promise<PrivateMcpCheck> {
    if (!runsElsewhere(this.deps.specOf(server))) return { ok: true };
    if (notebookId && (await this.allowed(notebookId)).includes(server)) return { ok: true };
    return {
      ok: false,
      code: 'privacy.mcp_remote',
      reason: `The ${server} tool server is not on this computer, and this notebook keeps its data here. Allow that server for this notebook in its privacy settings to use it`,
    };
  }
}

export function badNotebookError(): AncileError {
  return new AncileError({
    code: 'privacy.mcp_notebook',
    title: 'That notebook was not found',
    hint: 'Open the notebook from the list and try again.',
    status: 404,
    errorClass: 'permanent',
  });
}
