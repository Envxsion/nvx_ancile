/**
 * ------------------------------------------------------------------
 *  Title    |  What an engine is offered from the MCP pool
 *  Ref      |  EH1e · mcp/engine-proxy.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Engines see MCP servers only through NVX Ancile. For
 *           |  each thread this builds the one server an engine is
 *           |  offered ("ancile", the proxy at /mcp/engine/<engine>)
 *           |  in the form the engine takes, and checks afterwards
 *           |  that nothing else is on.
 *  How      |  `offerFor(engine, threadId)` answers with:
 *           |  - `acpServers`, for `session/new` and `session/load`'s
 *           |    `mcpServers` (an ACP engine merges them over its own,
 *           |    so the proxy is added; the call still asks as no trust
 *           |    flag is sent). Empty when the engine says it takes no
 *           |    http servers;
 *           |  - `codexConfig`, for `thread/start`'s `config`:
 *           |    mcp_servers.ancile.url and http_headers (this
 *           |    thread's token), default_tools_approval_mode
 *           |    "approve" (the gate decides, not Codex), and
 *           |    mcp_servers.<name>.enabled = false for every other
 *           |    server the person has (their own, plugins') and the
 *           |    built-in codex_apps;
 *           |  - `confirm(status)`, given Codex's reply to
 *           |    `mcpServerStatus/list {threadId}`: the servers still
 *           |    on besides ancile. They are kept per thread
 *           |    (`leaks`), shown on the engine's card, and
 *           |    `refuses(threadId, server)` tells the unasked-call
 *           |    check to refuse their calls.
 *  Note     |  EH1f: the engine's card lists a server left on (`onChange`),
 *           |  `forget` runs when a thread's engine session ends, and the
 *           |  status reader follows the pinned schema. Copilot (its SDK
 *           |  session takes `mcpServers`) and ACP engines that take http
 *           |  servers are offered the proxy; an ACP engine merges it over
 *           |  its own servers, which Ancile cannot switch off or see, and
 *           |  the card says so (acp/live.ts `mcpNote`).
 * ------------------------------------------------------------------
 */

import type { McpOfferLeak } from '@nvx/contracts';
import { ANCILE_MCP_SERVER } from '../claudecode/permission-map';
import { engineMcpToken } from './engine-proxy';

/** EH1f: how long a call through the MCP proxy is held for an answer before it is refused. */
export const PROXY_ASK_MS = 5 * 60_000;
/** Codex gives up on an MCP tool call after 60 s by default; it waits past the proxy's hold so the card decides. */
export const CODEX_TOOL_TIMEOUT_SEC = PROXY_ASK_MS / 1000 + 30;

/** An ACP http MCP server (the protocol's shape). */
export interface AcpHttpMcpServer {
  type: 'http';
  name: string;
  url: string;
  headers: { name: string; value: string }[];
}

export interface McpOffer {
  engine: string;
  threadId: string;
  acpServers: AcpHttpMcpServer[];
  codexConfig: Record<string, unknown>;
  /** The servers still on after the offer, from Codex's own status reply. Records them. */
  confirm(status: unknown): string[];
}

export interface McpOfferDeps {
  /** The per-boot secret the engine tokens are made with (the same as the proxy's). */
  secret: string;
  /** Where the proxy is, for this engine: `http://127.0.0.1:<port>/mcp/engine/<engine>`. */
  url(engine: string): string;
  /** The names of every other server Codex has: its own config, plugins', the status report. */
  codexOthers?(): Promise<string[]>;
  /** Told when a server is left on, so the card can say so. */
  onLeak?(leak: McpOfferLeak): void;
  /**
   * EH1f: told whenever an engine's list of servers left on changes (a thread's offer was checked, or a thread
   * ended), with every server still on in any of its threads, by name. The engine's card shows it.
   */
  onChange?(engine: string, servers: string[]): void;
}

/** Servers Codex always has, whatever the person set up. */
export const CODEX_BUILTIN_SERVERS = ['codex_apps'];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * `McpServerConnectionStatus` in the pinned app-server schema (Codex 0.167.0, test/native/codex-schema): the
 * `runtimeStatus` of a server in a `mcpServerStatus/list` reply. `null` is "unavailable, or the configuration
 * changed". A test holds this list to the pinned schema.
 */
export const CODEX_CONNECTION_STATES = [
  'notStarted',
  'starting',
  'connected',
  'authenticationRequired',
  'failed',
  'cancelled',
  'disabled',
] as const;
export type CodexConnectionState = (typeof CODEX_CONNECTION_STATES)[number];

/**
 * The servers in a `mcpServerStatus/list` reply, read as the pinned schema defines it (EH1f): `data` is the list,
 * each entry has a `name` and a `runtimeStatus` that is one of the states above or null. The reply has no `enabled`
 * flag. A server is off only when Codex says `disabled` or `cancelled`: `notStarted` and `starting` are servers it
 * will start (a thread has not used them yet), and a state this list does not know, or null, is read as on, since a
 * server wrongly believed off would be called unseen.
 */
export function statusServers(
  status: unknown,
): { name: string; on: boolean; state: CodexConnectionState | null }[] {
  const list = isObj(status) && Array.isArray(status.data) ? status.data : [];
  const out: { name: string; on: boolean; state: CodexConnectionState | null }[] = [];
  for (const s of list) {
    if (!isObj(s) || typeof s.name !== 'string' || !s.name) continue;
    const state = (CODEX_CONNECTION_STATES as readonly unknown[]).includes(s.runtimeStatus)
      ? (s.runtimeStatus as CodexConnectionState)
      : null;
    out.push({ name: s.name, on: state !== 'disabled' && state !== 'cancelled', state });
  }
  return out;
}

export class McpOfferService {
  private readonly leaked = new Map<string, Set<string>>();

  constructor(private readonly deps: McpOfferDeps) {}

  async offerFor(engine: string, threadId: string, opts: { http?: boolean } = {}): Promise<McpOffer> {
    const url = this.deps.url(engine);
    const bearer = `Bearer ${engineMcpToken(this.deps.secret, engine, threadId)}`;
    const acpServers: AcpHttpMcpServer[] =
      opts.http === false
        ? []
        : [
            {
              type: 'http',
              name: ANCILE_MCP_SERVER,
              url,
              headers: [{ name: 'Authorization', value: bearer }],
            },
          ];

    const codexConfig: Record<string, unknown> = {
      [`mcp_servers.${ANCILE_MCP_SERVER}.url`]: url,
      [`mcp_servers.${ANCILE_MCP_SERVER}.http_headers`]: { Authorization: bearer },
      [`mcp_servers.${ANCILE_MCP_SERVER}.default_tools_approval_mode`]: 'approve',
      [`mcp_servers.${ANCILE_MCP_SERVER}.enabled`]: true,
      [`mcp_servers.${ANCILE_MCP_SERVER}.tool_timeout_sec`]: CODEX_TOOL_TIMEOUT_SEC,
    };
    if (engine === 'codex') {
      const others = new Set([
        ...CODEX_BUILTIN_SERVERS,
        ...((await this.deps.codexOthers?.().catch(() => [])) ?? []),
      ]);
      others.delete(ANCILE_MCP_SERVER);
      for (const name of others) codexConfig[`mcp_servers.${name}.enabled`] = false;
    }

    return {
      engine,
      threadId,
      acpServers,
      codexConfig,
      confirm: (status) => {
        const on = statusServers(status)
          .filter((s) => s.on && s.name !== ANCILE_MCP_SERVER)
          .map((s) => s.name);
        const key = `${engine}:${threadId}`;
        if (on.length) this.leaked.set(key, new Set(on));
        else this.leaked.delete(key);
        for (const server of on) this.deps.onLeak?.({ engine, thread_id: threadId, server });
        this.changed(engine);
        return on;
      },
    };
  }

  private changed(engine: string): void {
    if (!this.deps.onChange) return;
    const names = new Set<string>();
    for (const l of this.leaks()) if (l.engine === engine) names.add(l.server);
    this.deps.onChange(engine, [...names].sort());
  }

  /** Servers an engine still has on in a thread, after the offer. */
  leaks(): McpOfferLeak[] {
    const out: McpOfferLeak[] = [];
    for (const [key, servers] of this.leaked) {
      const at = key.indexOf(':');
      for (const server of servers)
        out.push({ engine: key.slice(0, at), thread_id: key.slice(at + 1), server });
    }
    return out;
  }

  /** True when a call to this server, from this engine's thread, is refused: the server was left on. */
  refuses(engine: string, threadId: string, server: string): boolean {
    return this.leaked.get(`${engine}:${threadId}`)?.has(server) === true;
  }

  /**
   * The unasked-call check's word on an MCP call an engine made without asking, by the title Codex gives it
   * ("<server>.<tool>"). true: a call to Ancile's own proxy, which the gate decides there on its real arguments.
   * false: a server the offer left on, so the call is refused. undefined: not an MCP call this knows.
   */
  unaskedVerdict(engine: string, threadId: string, title: unknown): boolean | undefined {
    if (typeof title !== 'string') return undefined;
    const dot = title.indexOf('.');
    if (dot <= 0) return undefined;
    const server = title.slice(0, dot);
    if (server === ANCILE_MCP_SERVER) return true;
    return this.refuses(engine, threadId, server) ? false : undefined;
  }

  /** The thread ended (EH1f: acp/live.ts calls this when it lets a thread's engine session go). */
  forget(engine: string, threadId: string): void {
    if (this.leaked.delete(`${engine}:${threadId}`)) this.changed(engine);
  }
}
