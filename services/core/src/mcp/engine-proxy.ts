/**
 * ------------------------------------------------------------------
 *  Title    |  One MCP proxy for every engine
 *  Ref      |  EH1e · claudecode/mcp-server.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Give a Codex thread or an ACP engine's session the same
 *           |  server Claude Code gets ("ancile": the notebook's
 *           |  sources, memory and the tools of every MCP server Core
 *           |  hosts), so no engine calls a server Ancile cannot see
 *           |  and every call goes through the gate.
 *  How      |  The same code as /mcp/claude (ClaudeMcpEndpoint), served
 *           |  at /mcp/engine/<engine>. Each engine has its own key,
 *           |  made from the per-boot secret and the engine's id, and
 *           |  a token is "<thread id>.<HMAC of it under that key>".
 *           |  A token therefore binds one thread AND one engine: a
 *           |  token for Codex does not open the Gemini route, and a
 *           |  thread cannot claim another. The gate sees the call as
 *           |  `agent:acp:<engine>`, the principal the engine's own
 *           |  tool calls already carry.
 *  Note     |  EH1f: a gate "ask" raises the same approval card any
 *           |  other ask raises (acp/live.ts `askProxied`) and the call
 *           |  is held open until it is answered; a timeout, or the
 *           |  engine dropping the request, refuses it. A one-call pass
 *           |  the person's earlier approval left still runs it without
 *           |  a card. Chosen over Codex's elicitation because it gives
 *           |  one card and one decision for every engine, not Codex
 *           |  alone, and the gate has already decided once, here.
 * ------------------------------------------------------------------
 */

import { type ClaudeMcpDeps, ClaudeMcpEndpoint, threadToken, tokenThread } from '../claudecode/mcp-server';

/** The principal the gate sees for an engine's calls through the proxy. */
export const engineMcpPrincipal = (engine: string) => `agent:acp:${engine}`;

const ENGINE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const isEngineId = (s: string) => ENGINE_ID.test(s);

/** The key a token for this engine is made with. */
const engineKey = (secret: string, engine: string) => `${secret}\u0000engine\u0000${engine}`;

/** The bearer token for one engine's session in one thread. */
export function engineMcpToken(secret: string, engine: string, threadId: string): string {
  return threadToken(engineKey(secret, engine), threadId);
}

/** The thread a token is for under this engine, or null. */
export function engineTokenThread(secret: string, engine: string, token: string): string | null {
  return tokenThread(engineKey(secret, engine), token);
}

type AskArgs = Parameters<NonNullable<ClaudeMcpDeps['ask']>>[1];

export type EngineMcpDeps = Omit<ClaudeMcpDeps, 'principal' | 'who' | 'ask'> & {
  /**
   * EH1f: raise the approval card for an engine's call the gate said "ask" about, and hold the call for the answer
   * (acp/live.ts `askProxied`). Absent: such a call runs only on a pass, as before.
   */
  ask?(engine: string, threadId: string, a: AskArgs): Promise<{ allow: boolean; reason?: string }>;
};

export class EngineMcpProxy {
  private readonly endpoints = new Map<string, ClaudeMcpEndpoint>();

  constructor(private readonly deps: EngineMcpDeps) {}

  private endpoint(engine: string): ClaudeMcpEndpoint {
    let e = this.endpoints.get(engine);
    if (!e) {
      const { ask, ...rest } = this.deps;
      e = new ClaudeMcpEndpoint({
        ...rest,
        ...(ask && { ask: (threadId: string, a: AskArgs) => ask(engine, threadId, a) }),
        secret: engineKey(this.deps.secret, engine),
        principal: engineMcpPrincipal(engine),
        who: 'an engine',
      });
      this.endpoints.set(engine, e);
    }
    return e;
  }

  /** The request for /mcp/engine/<engine>. */
  readonly handle = (engine: string, req: Request): Promise<Response> => {
    if (!isEngineId(engine))
      return Promise.resolve(
        new Response(
          JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Unknown engine.' }, id: null }),
          {
            status: 404,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );
    return this.endpoint(engine).handle(req);
  };
}
