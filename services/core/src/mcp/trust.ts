/**
 * ------------------------------------------------------------------
 *  Title    |  Tools you have approved a call of
 *  Ref      |  FB-review-16nov T17, D13 · DESIGN.md §5.2 · GH1g item 2
 *           |  (B13)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A tool server says its own tools only read (`readOnlyHint`,
 *           |  or `sh.nvx.ancile/tier: auto`). That is the server's word
 *           |  about itself, so it is advice: until you have approved a
 *           |  call of that tool once, the tool is gated and asks. After
 *           |  that the hint stands, until the server changes its list.
 *  How      |  The gate tells the guard (guard.ts) when you said yes to a
 *           |  call of an MCP tool (Gate.recheck). The guard keeps one
 *           |  key per tool here and tells the manager (manager.ts),
 *           |  which registers the tool again at the tier it earned. A
 *           |  changed list, or a removed server, forgets its tools'
 *           |  trust. Your own override in config or Settings is not
 *           |  advice: it always wins.
 *  Note     |  Only ever a way to be less strict than the default after
 *           |  your yes; never a way to allow without one. Kept in
 *           |  core.mcp_tool_trust (migration 0083): action keys only.
 * ------------------------------------------------------------------
 */

import type { McpToolOrigin } from '@nvx/contracts';
import type { Sql } from 'postgres';

export interface TrustStore {
  listTrusted(): Promise<string[]>;
  putTrusted(key: string): Promise<void>;
  /** Every key that starts with `prefix`. */
  dropTrusted(prefix: string): Promise<void>;
}

/** `host|mcp.server.tool`: the origin keeps Claude Code's own servers apart from ours. */
export const trustKey = (origin: McpToolOrigin, action: string) => `${origin}|${action}`;
const serverPrefix = (origin: McpToolOrigin, server: string) => `${origin}|mcp.${server}.`;

export class ToolTrust {
  private readonly keys = new Set<string>();
  private loading: Promise<void> | null = null;

  constructor(private readonly store?: Partial<TrustStore>) {}

  /** Read the kept keys once. A store that cannot be read leaves every tool untrusted (the strict side). */
  load(): Promise<void> {
    this.loading ??= (this.store?.listTrusted?.() ?? Promise.resolve([] as string[]))
      .then((rows) => {
        for (const k of rows) this.keys.add(k);
      })
      .catch(() => undefined);
    return this.loading;
  }

  has(origin: McpToolOrigin, server: string, tool: string): boolean {
    return this.keys.has(trustKey(origin, `mcp.${server}.${tool}`));
  }

  /** Returns true when this was the first yes for the tool. */
  async add(origin: McpToolOrigin, action: string): Promise<boolean> {
    await this.load();
    const key = trustKey(origin, action);
    if (this.keys.has(key)) return false;
    this.keys.add(key);
    await this.store?.putTrusted?.(key).catch(() => undefined);
    return true;
  }

  /** The server's list changed, or it is gone: its tools earn their tier again. */
  async dropServer(origin: McpToolOrigin, server: string): Promise<void> {
    await this.load();
    const prefix = serverPrefix(origin, server);
    for (const k of [...this.keys]) if (k.startsWith(prefix)) this.keys.delete(k);
    await this.store?.dropTrusted?.(prefix).catch(() => undefined);
  }
}

export class MemoryTrustStore implements TrustStore {
  readonly keys = new Set<string>();
  async listTrusted() {
    return [...this.keys];
  }
  async putTrusted(key: string) {
    this.keys.add(key);
  }
  async dropTrusted(prefix: string) {
    for (const k of [...this.keys]) if (k.startsWith(prefix)) this.keys.delete(k);
  }
}

export class PgTrustStore implements TrustStore {
  constructor(private readonly sql: Sql) {}

  async listTrusted(): Promise<string[]> {
    const rows = await this.sql<{ key: string }[]>`select key from core.mcp_tool_trust`;
    return rows.map((r) => r.key);
  }

  async putTrusted(key: string): Promise<void> {
    await this.sql`insert into core.mcp_tool_trust (key) values (${key}) on conflict (key) do nothing`;
  }

  async dropTrusted(prefix: string): Promise<void> {
    await this.sql`delete from core.mcp_tool_trust where starts_with(key, ${prefix})`;
  }
}
