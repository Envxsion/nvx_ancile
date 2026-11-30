/**
 * EH1e: what an engine is offered from the shared MCP pool. Codex is offered the proxy and every other server is
 * switched off; an ACP engine gets the proxy in session/new; a server an engine still has on is caught. The clients
 * are driven against in-process fakes of the two protocols. Nothing is installed or started.
 */
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CODEX, DEEPSEEK } from '../../src/acp/catalog';
import { AcpClient, type EngineProcess } from '../../src/acp/client';
import { denyHost } from '../../src/acp/signin';
import { engineMcpToken, engineTokenThread } from '../../src/mcp/engine-proxy';
import { McpOfferService, PROXY_ASK_MS, statusServers } from '../../src/mcp/offer';
import { CodexClient } from '../../src/native/codex';

const SECRET = 's'.repeat(43);
const URL_OF = (engine: string) => `http://127.0.0.1:7700/mcp/engine/${engine}`;

const make = (others: string[] = [], onLeak?: (l: unknown) => void) =>
  new McpOfferService({
    secret: SECRET,
    url: URL_OF,
    codexOthers: async () => others,
    ...(onLeak && { onLeak }),
  });

describe('the offer', () => {
  it('gives Codex the proxy with the gate deciding, and switches every other server off', async () => {
    const offer = await make(['notes', 'figma', 'ancile']).offerFor('codex', 'thr_1');
    const c = offer.codexConfig;
    expect(c['mcp_servers.ancile.url']).toBe(URL_OF('codex'));
    expect(c['mcp_servers.ancile.default_tools_approval_mode']).toBe('approve');
    expect(c['mcp_servers.ancile.enabled']).toBe(true);
    // Codex waits for a held call longer than the proxy holds it, so the approval card decides, not Codex's 60 s.
    expect(c['mcp_servers.ancile.tool_timeout_sec']).toBeGreaterThan(PROXY_ASK_MS / 1000);
    const headers = c['mcp_servers.ancile.http_headers'] as { Authorization: string };
    const token = headers.Authorization.replace(/^Bearer /, '');
    expect(engineTokenThread(SECRET, 'codex', token)).toBe('thr_1');
    // Every other server is off: the person's, a plugin's and the built-in connectors. Never ancile itself.
    expect(c['mcp_servers.notes.enabled']).toBe(false);
    expect(c['mcp_servers.figma.enabled']).toBe(false);
    expect(c['mcp_servers.codex_apps.enabled']).toBe(false);
    const enabled = Object.entries(c).filter(([k, v]) => k.endsWith('.enabled') && v === true);
    expect(enabled.map(([k]) => k)).toEqual(['mcp_servers.ancile.enabled']);
  });

  it('still switches the built-in connectors off when the other names cannot be read', async () => {
    const svc = new McpOfferService({
      secret: SECRET,
      url: URL_OF,
      codexOthers: async () => {
        throw new Error('codex did not answer');
      },
    });
    const offer = await svc.offerFor('codex', 'thr_1');
    expect(offer.codexConfig['mcp_servers.codex_apps.enabled']).toBe(false);
  });

  it('gives an ACP engine the proxy as an http server in the shape the protocol uses', async () => {
    const offer = await make().offerFor('gemini', 'thr_2');
    expect(offer.acpServers).toHaveLength(1);
    const s = offer.acpServers[0] as {
      type: string;
      name: string;
      url: string;
      headers: { name: string; value: string }[];
    };
    expect(s).toMatchObject({ type: 'http', name: 'ancile', url: URL_OF('gemini') });
    expect(s.headers).toEqual([{ name: 'Authorization', value: expect.stringMatching(/^Bearer thr_2\./) }]);
    expect(engineTokenThread(SECRET, 'gemini', s.headers[0]?.value.slice(7) as string)).toBe('thr_2');
    // An engine that takes no http servers is offered none.
    expect((await make().offerFor('gemini', 'thr_2', { http: false })).acpServers).toEqual([]);
  });

  it('binds a token to one thread and one engine', () => {
    const t = engineMcpToken(SECRET, 'codex', 'thr_1');
    expect(engineTokenThread(SECRET, 'codex', t)).toBe('thr_1');
    expect(engineTokenThread(SECRET, 'gemini', t)).toBeNull();
    expect(engineTokenThread(SECRET, 'codex', t.replace('thr_1', 'thr_2'))).toBeNull();
    expect(engineTokenThread('x'.repeat(43), 'codex', t)).toBeNull();
  });
});

describe('checking what the engine says is on', () => {
  const status = (list: unknown[]) => ({ data: list });

  it('reads the report the way the pinned schema defines it (EH1f)', () => {
    expect(
      statusServers(
        status([
          { name: 'a', runtimeStatus: 'connected' },
          { name: 'b', runtimeStatus: 'disabled' },
          { name: 'c', runtimeStatus: 'notStarted' },
          { name: 'd', runtimeStatus: 'starting' },
          { name: 'e', runtimeStatus: 'cancelled' },
          { name: 'f', runtimeStatus: 'failed' },
          { name: 'g', runtimeStatus: 'authenticationRequired' },
          { name: 'h', runtimeStatus: null },
          // Not in the schema: ignored as a signal. `enabled` is not a field of the reply, and a state this build
          // does not know is read as on, since a server believed off by mistake would be called unseen.
          { name: 'i', enabled: false },
          { name: 'j', runtimeStatus: 'sleeping' },
        ]),
      ),
    ).toEqual([
      { name: 'a', on: true, state: 'connected' },
      { name: 'b', on: false, state: 'disabled' },
      { name: 'c', on: true, state: 'notStarted' },
      { name: 'd', on: true, state: 'starting' },
      { name: 'e', on: false, state: 'cancelled' },
      { name: 'f', on: true, state: 'failed' },
      { name: 'g', on: true, state: 'authenticationRequired' },
      { name: 'h', on: true, state: null },
      { name: 'i', on: true, state: null },
      { name: 'j', on: true, state: null },
    ]);
    // Only `data` is the list; a bare array or another key is not the reply.
    expect(statusServers(null)).toEqual([]);
    expect(statusServers([{ name: 'a', runtimeStatus: 'connected' }])).toEqual([]);
    expect(statusServers({ servers: [{ name: 'a', runtimeStatus: 'connected' }] })).toEqual([]);
  });

  it('records a server left on, tells the card, and refuses its calls; ancile alone is fine', async () => {
    const leaks: unknown[] = [];
    const svc = make(['notes'], (l) => leaks.push(l));
    const offer = await svc.offerFor('codex', 'thr_1');
    expect(
      offer.confirm(
        status([
          { name: 'ancile', runtimeStatus: 'connected' },
          { name: 'notes', runtimeStatus: 'disabled' },
        ]),
      ),
    ).toEqual([]);
    expect(svc.leaks()).toEqual([]);
    const left = offer.confirm(
      status([
        { name: 'ancile', runtimeStatus: 'connected' },
        { name: 'notes', runtimeStatus: 'connected' },
        { name: 'plugin-x', runtimeStatus: 'starting' },
      ]),
    );
    expect(left).toEqual(['notes', 'plugin-x']);
    expect(leaks).toEqual([
      { engine: 'codex', thread_id: 'thr_1', server: 'notes' },
      { engine: 'codex', thread_id: 'thr_1', server: 'plugin-x' },
    ]);
    expect(svc.leaks()).toHaveLength(2);
    expect(svc.refuses('codex', 'thr_1', 'notes')).toBe(true);
    expect(svc.refuses('codex', 'thr_1', 'ancile')).toBe(false);
    expect(svc.refuses('codex', 'thr_2', 'notes')).toBe(false);
    svc.forget('codex', 'thr_1');
    expect(svc.refuses('codex', 'thr_1', 'notes')).toBe(false);
  });
});

/* ---- The clients, against in-process fakes ----------------------------------------------- */

function fakeEngine(handlers: Record<string, (params: Record<string, unknown>) => unknown>) {
  const toClient = new PassThrough();
  const fromClient = new PassThrough();
  const child = Object.assign(new EventEmitter(), {
    stdin: fromClient,
    stdout: toClient,
    pid: 1,
    kill: () => true,
  });
  const proc = { child, stderr: () => '' } as unknown as EngineProcess;
  const seen: { method: string; params: Record<string, unknown> }[] = [];
  let buf = '';
  fromClient.setEncoding('utf8');
  fromClient.on('data', (chunk: string) => {
    buf += chunk;
    let nl = buf.indexOf('\n');
    while (nl >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      nl = buf.indexOf('\n');
      const m = JSON.parse(line) as { id?: unknown; method?: string; params?: Record<string, unknown> };
      if (!m.method) continue;
      seen.push({ method: m.method, params: m.params ?? {} });
      if (m.id === undefined) continue;
      const h = handlers[m.method];
      toClient.write(`${JSON.stringify({ id: m.id, result: h ? h(m.params ?? {}) : {} })}\n`);
    }
  });
  return { proc, seen };
}

describe('the ACP client', () => {
  const acp = (mcpCaps: unknown) =>
    fakeEngine({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { mcpCapabilities: mcpCaps },
        authMethods: [],
      }),
      'session/new': () => ({ sessionId: 's1' }),
    });

  it('sends the proxy in session/new when the engine takes http servers', async () => {
    const f = acp({ http: true, sse: true });
    const svc = make();
    const client = await AcpClient.start(
      { cmd: 'x', args: [], cwd: '/' },
      denyHost,
      DEEPSEEK.capabilities,
      'gemini',
      {
        spawn: () => f.proc,
        mcpOffer: (caps) => svc.offerFor('gemini', 'thr_1', caps),
      },
    );
    await client.newSession('/work');
    const sent = f.seen.find((m) => m.method === 'session/new')?.params.mcpServers as {
      name: string;
      type: string;
      url: string;
    }[];
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ name: 'ancile', type: 'http', url: URL_OF('gemini') });
    client.close();
  });

  it('sends nothing when the engine says it takes no http servers, or when nothing is offered', async () => {
    const f = acp({ http: false });
    const svc = make();
    const a = await AcpClient.start({ cmd: 'x', args: [], cwd: '/' }, denyHost, DEEPSEEK.capabilities, 'e', {
      spawn: () => f.proc,
      mcpOffer: (caps) => svc.offerFor('gemini', 'thr_1', caps),
    });
    await a.newSession('/work');
    expect(f.seen.find((m) => m.method === 'session/new')?.params.mcpServers).toEqual([]);
    a.close();
    const g = acp({ http: true });
    const b = await AcpClient.start({ cmd: 'x', args: [], cwd: '/' }, denyHost, DEEPSEEK.capabilities, 'e', {
      spawn: () => g.proc,
    });
    await b.newSession('/work');
    expect(g.seen.find((m) => m.method === 'session/new')?.params.mcpServers).toEqual([]);
    b.close();
  });

  it('survives an offer that throws: no servers, the session still starts', async () => {
    const f = acp({ http: true });
    const client = await AcpClient.start(
      { cmd: 'x', args: [], cwd: '/' },
      denyHost,
      DEEPSEEK.capabilities,
      'e',
      {
        spawn: () => f.proc,
        mcpOffer: async () => {
          throw new Error('no offer');
        },
      },
    );
    await client.newSession('/work');
    expect(f.seen.find((m) => m.method === 'session/new')?.params.mcpServers).toEqual([]);
    client.close();
  });
});

describe('the Codex client', () => {
  function codex(statusReply: unknown) {
    return fakeEngine({
      initialize: () => ({ userAgent: 'nvx-ancile/0.167.0 (Windows 10; x86_64)', codexHome: '/codex/home' }),
      'account/read': () => ({
        account: { type: 'chatgpt', email: 'a@b.test', planType: 'plus' },
        requiresOpenaiAuth: true,
      }),
      'account/rateLimits/read': () => ({}),
      'thread/start': () => ({ thread: { id: 'thr_codex' } }),
      'mcpServerStatus/list': () => statusReply,
    });
  }

  it('puts the proxy in thread/start, switches the others off, and asks which are still on', async () => {
    const f = codex({
      data: [
        { name: 'ancile', runtimeStatus: 'connected' },
        { name: 'notes', runtimeStatus: 'connected' },
      ],
    });
    const svc = make(['notes']);
    const client = await CodexClient.start(
      { cmd: 'x', args: [], cwd: '/' },
      denyHost,
      CODEX.capabilities,
      'Codex',
      {
        spawn: () => f.proc,
        mcpOffer: (caps) => svc.offerFor('codex', 'thr_1', caps),
      },
    );
    expect(client.codexHome).toBe('/codex/home');
    await client.newSession('/work');
    const start = f.seen.find((m) => m.method === 'thread/start')?.params as {
      config: Record<string, unknown>;
    };
    expect(start.config['mcp_servers.ancile.url']).toBe(URL_OF('codex'));
    expect(start.config['mcp_servers.ancile.default_tools_approval_mode']).toBe('approve');
    expect(start.config['mcp_servers.notes.enabled']).toBe(false);
    expect(start.config['mcp_servers.codex_apps.enabled']).toBe(false);
    // EH1d's untrusted trust entry stays beside the offer: one config, neither replaces the other.
    expect(start.config.projects).toEqual({ [resolve('/work')]: { trust_level: 'untrusted' } });
    await new Promise((r) => setTimeout(r, 20));
    const asked = f.seen.find((m) => m.method === 'mcpServerStatus/list');
    expect(asked?.params).toEqual({ threadId: 'thr_codex' });
    // Codex said notes is still on after all: caught, and its calls are refused.
    expect(svc.leaks()).toEqual([{ engine: 'codex', thread_id: 'thr_1', server: 'notes' }]);
    expect(svc.refuses('codex', 'thr_1', 'notes')).toBe(true);
    client.close();
  });

  it('sends no MCP settings when nothing is offered, and can report its own servers', async () => {
    const f = codex({ data: [{ name: 'x' }] });
    const client = await CodexClient.start(
      { cmd: 'x', args: [], cwd: '/' },
      denyHost,
      CODEX.capabilities,
      'Codex',
      { spawn: () => f.proc },
    );
    await client.newSession('/work');
    const start = f.seen.find((m) => m.method === 'thread/start');
    expect(start).toBeDefined();
    const config = (start?.params as { config: Record<string, unknown> } | undefined)?.config ?? {};
    expect(Object.keys(config).filter((k) => k.startsWith('mcp_servers'))).toEqual([]);
    expect(config.projects).toBeDefined();
    expect(f.seen.some((m) => m.method === 'mcpServerStatus/list')).toBe(false);
    expect(await client.mcpStatus()).toEqual({ data: [{ name: 'x' }] });
    client.close();
  });
});
