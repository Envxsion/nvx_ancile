/**
 * ------------------------------------------------------------------
 *  Title    |  When each MCP server was last used
 *  Ref      |  EH1e, MC4 (spec EH1e)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The MCP list shows servers that are connected or have
 *           |  been used. "Used" is a plain fact: a tool of the server
 *           |  ran, for any model or engine.
 *  How      |  `touch(server)` is called by the manager when a tool
 *           |  runs. The time is kept in the settings key `mcp.usage`
 *           |  ({ server: ISO time }), written at most once a minute
 *           |  per server, so a busy server does not write on every
 *           |  call. A server removed in the app is forgotten.
 * ------------------------------------------------------------------
 */

import type { SettingsStore } from '../settings';

export const MCP_USAGE_SETTING = 'mcp.usage';
const WRITE_EVERY_MS = 60_000;

export class McpUsage {
  private cache: Record<string, string> | null = null;
  private lastWrite = new Map<string, number>();
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly settings: SettingsStore,
    private readonly now: () => number = Date.now,
  ) {}

  private async load(): Promise<Record<string, string>> {
    if (!this.cache) {
      const v = await this.settings.get<Record<string, string>>(MCP_USAGE_SETTING).catch(() => undefined);
      this.cache = v && typeof v === 'object' ? { ...v } : {};
    }
    return this.cache;
  }

  /** A tool of this server ran. Never throws. */
  touch(server: string): void {
    const at = this.now();
    const last = this.lastWrite.get(server);
    if (last !== undefined && at - last < WRITE_EVERY_MS) return;
    this.lastWrite.set(server, at);
    this.chain = this.chain
      .then(async () => {
        const all = await this.load();
        all[server] = new Date(at).toISOString();
        await this.settings.set(MCP_USAGE_SETTING, all);
      })
      .catch(() => undefined);
  }

  /** The last time each server was used. */
  async all(): Promise<Record<string, string>> {
    await this.chain;
    return { ...(await this.load()) };
  }

  async forget(server: string): Promise<void> {
    await this.chain;
    const all = await this.load();
    this.lastWrite.delete(server);
    if (!(server in all)) return;
    delete all[server];
    await this.settings.set(MCP_USAGE_SETTING, all);
  }
}
