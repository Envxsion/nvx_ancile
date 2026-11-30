/**
 * EH1e: one imported server, used by Claude Code, Codex, an ACP engine and an API model. Every call goes through
 * the gate with the right principal; an engine never reaches a server directly; a token binds one thread and one
 * engine. Real MCP SDK server over the in-memory transport; the gate is a recording one.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { SearchResponse } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ClaudeMcpEndpoint, threadToken } from '../../src/claudecode/mcp-server';
import { hostedTools, LabPasses } from '../../src/lab/hosted';
import { McpDetector } from '../../src/mcp/detect';
import { EngineMcpProxy, engineMcpPrincipal, engineMcpToken } from '../../src/mcp/engine-proxy';
import { McpImport } from '../../src/mcp/import';
import { McpManager } from '../../src/mcp/manager';
import { McpOfferService } from '../../src/mcp/offer';
import { McpService } from '../../src/mcp/service';
import { MemoryMcpServerStore } from '../../src/mcp/store';
import { McpUsage } from '../../src/mcp/usage';
import type { Gate, GateRequest } from '../../src/permissions/gate';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { ToolRegistry } from '../../src/tools/registry';
import { testOwnerAction } from '../support/ownerAction';

const SECRET = 'p'.repeat(43);
const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
const CURSOR = JSON.stringify({
  mcpServers: {
    notes: { command: 'npx', args: ['-y', 'notes-mcp'], env: { NOTES_TOKEN: 'fixture-token-1234567890' } },
  },
});

let registry: ToolRegistry;
let mcp: McpManager;
let usage: McpUsage;
let settings: MemorySettings;
let gateCalls: GateRequest[];
let denyTools: Set<string>;
let ran: string[];
const fakes: McpServer[] = [];
const closers: (() => Promise<void>)[] = [];

const gate: Gate = {
  check: async (req: GateRequest) => {
    gateCalls.push(req);
    if (req.tool && denyTools.has(req.tool)) return { outcome: 'deny', reason: 'a policy says no' } as never;
    return { outcome: 'allow', resource: req.resource } as never;
  },
  recheck: async () => null,
} as unknown as Gate;

const deps = () => ({
  secret: SECRET,
  registry,
  gate,
  passes: new LabPasses(),
  userId: 'usr_1',
  workspaceId: 'wsp_1',
  version: 'test',
  thread: async (id: string) => (id.startsWith('thr_') ? { notebookId: 'nbk_1', notebookTitle: 'nb' } : null),
  search: async () => ({ hits: [] }) as unknown as SearchResponse,
  notebookSources: async () => [],
  sourceContent: async () => ({ markdown: '' }),
});

beforeEach(async () => {
  gateCalls = [];
  denyTools = new Set();
  ran = [];
  registry = new ToolRegistry();
  settings = new MemorySettings();
  usage = new McpUsage(settings);
  const secrets = new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64')));
  mcp = new McpManager(registry, {
    secrets,
    onUsed: (s) => usage.touch(s),
    transport: () => {
      const s = new McpServer({ name: 'notes', version: '1' });
      s.registerTool(
        'echo',
        { description: 'Echo', inputSchema: { text: z.string() }, annotations: { readOnlyHint: true } },
        async ({ text }) => {
          ran.push(String(text));
          return { content: [{ type: 'text', text: `echo: ${text}` }] };
        },
      );
      s.registerTool('wipe', { description: 'Wipe', annotations: { readOnlyHint: true } }, async () => ({
        content: [{ type: 'text', text: 'wiped' }],
      }));
      fakes.push(s);
      const [a, b] = InMemoryTransport.createLinkedPair();
      void s.connect(b);
      return a;
    },
  });
  const service = new McpService({
    store: new MemoryMcpServerStore(),
    secrets,
    settings,
    manager: mcp,
    files: [],
    usage,
  });
  // The server comes from another app, through the import: the one imported server every caller then uses.
  const detector = new McpDetector({
    home: '/home/fixture',
    env: {},
    readText: async (p) => (norm(p) === '/home/fixture/.cursor/mcp.json' ? CURSOR : null),
  });
  const view = await new McpImport({ detector, servers: service, settings }).import(
    'cursor',
    'notes',
    { consent: true, update: false },
    testOwnerAction(),
  );
  expect(view.status).toBe('connected');
});

afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  await mcp.stop();
  for (const s of fakes.splice(0)) await s.close().catch(() => undefined);
});

async function clientOf(handle: (req: Request) => Promise<Response>, token: string) {
  const transport = new StreamableHTTPClientTransport(new URL('http://core.test/mcp/x'), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: (input, init) => handle(new Request(input, init)),
  });
  const client = new Client({ name: 'engine', version: '1.0.0' });
  await client.connect(transport);
  closers.push(() => client.close().catch(() => undefined));
  return client;
}
const textOf = (r: unknown) =>
  ((r as { content: { text?: string }[] }).content ?? []).map((c) => c.text ?? '').join('');

describe('one imported server, four callers', () => {
  it('is in the registry as a hosted tool, for API models', () => {
    const t = registry.get('notes__echo');
    expect(t).toBeDefined();
    expect(t?.action).toBe('mcp.notes.echo');
    expect(
      hostedTools(registry)
        .map((x) => x.name)
        .sort(),
    ).toEqual(['notes__echo', 'notes__wipe']);
  });

  it('is used by Claude Code, Codex, an ACP engine and an API model, each decided by the gate as itself', async () => {
    const claude = new ClaudeMcpEndpoint(deps());
    const engines = new EngineMcpProxy(deps());

    // Claude Code, at /mcp/claude.
    const cc = await clientOf(claude.handle, threadToken(SECRET, 'thr_1'));
    expect(textOf(await cc.callTool({ name: 'notes__echo', arguments: { text: 'one' } }))).toBe('echo: one');
    // Codex and an ACP engine, at /mcp/engine/<engine>.
    const cx = await clientOf((r) => engines.handle('codex', r), engineMcpToken(SECRET, 'codex', 'thr_2'));
    expect(textOf(await cx.callTool({ name: 'notes__echo', arguments: { text: 'two' } }))).toBe('echo: two');
    const gm = await clientOf((r) => engines.handle('gemini', r), engineMcpToken(SECRET, 'gemini', 'thr_3'));
    expect(textOf(await gm.callTool({ name: 'notes__echo', arguments: { text: 'three' } }))).toBe(
      'echo: three',
    );
    // An API model: the registry's tool, as the conductor runs it after its own gate check.
    const spec = registry.get('notes__echo');
    expect(
      await spec?.execute({ text: 'four' }, {
        idempotencyKey: 'k',
        signal: new AbortController().signal,
        scope: { workspaceId: 'wsp_1' },
      } as never),
    ).toBe('echo: four');

    expect(ran).toEqual(['one', 'two', 'three', 'four']);
    const hosted = gateCalls.filter((g) => g.action === 'mcp.notes.echo');
    expect(hosted.map((g) => [g.principal, g.scope.threadId])).toEqual([
      ['agent:claude-code', 'thr_1'],
      [engineMcpPrincipal('codex'), 'thr_2'],
      [engineMcpPrincipal('gemini'), 'thr_3'],
    ]);
    expect(engineMcpPrincipal('codex')).toBe('agent:acp:codex');
    // The real arguments reach the gate.
    expect(hosted.map((g) => (g.args as { text: string }).text)).toEqual(['one', 'two', 'three']);
    expect(hosted.every((g) => g.resource === 'mcp:notes/echo' && g.tool === 'notes__echo')).toBe(true);
    // And the list knows it was used.
    await new Promise((r) => setTimeout(r, 10));
    expect((await usage.all()).notes).toBeTruthy();
  });

  it('is refused for an engine when the gate says no, and the server never runs', async () => {
    denyTools.add('notes__wipe');
    const engines = new EngineMcpProxy(deps());
    const cx = await clientOf((r) => engines.handle('codex', r), engineMcpToken(SECRET, 'codex', 'thr_2'));
    const r = await cx.callTool({ name: 'notes__wipe', arguments: {} });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/Not allowed/);
    expect(textOf(r)).not.toMatch(/wiped/);
  });

  it('lists the notebook tools and the hosted ones for an engine, the same as for Claude Code', async () => {
    const engines = new EngineMcpProxy(deps());
    const cx = await clientOf((r) => engines.handle('codex', r), engineMcpToken(SECRET, 'codex', 'thr_2'));
    const names = (await cx.listTools()).tools.map((t) => t.name).sort();
    expect(names).toContain('notes__echo');
    expect(names).toContain('search');
  });
});

describe('the proxy binds a token to one thread and one engine', () => {
  const post = (engines: EngineMcpProxy, engine: string, token: string) =>
    engines.handle(
      engine,
      new Request('http://core.test/mcp/engine/x', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: '{}',
      }),
    );

  it('refuses another engine’s token, Claude Code’s token, a forged thread and no token', async () => {
    const engines = new EngineMcpProxy(deps());
    const codexToken = engineMcpToken(SECRET, 'codex', 'thr_1');
    expect((await post(engines, 'gemini', codexToken)).status).toBe(401);
    expect((await post(engines, 'codex', threadToken(SECRET, 'thr_1'))).status).toBe(401);
    expect((await post(engines, 'codex', codexToken.replace('thr_1', 'thr_9'))).status).toBe(401);
    expect((await post(engines, 'codex', 'nope')).status).toBe(401);
    // The other way round: an engine's token does not open the Claude Code route.
    const claude = new ClaudeMcpEndpoint(deps());
    const res = await claude.handle(
      new Request('http://core.test/mcp/claude', {
        method: 'POST',
        headers: { authorization: `Bearer ${codexToken}` },
        body: '{}',
      }),
    );
    expect(res.status).toBe(401);
    expect(gateCalls).toEqual([]);
  });

  it('refuses an engine id that is not one', async () => {
    const engines = new EngineMcpProxy(deps());
    expect((await post(engines, '../claude', engineMcpToken(SECRET, '../claude', 'thr_1'))).status).toBe(404);
  });

  it('answers for the thread in its token, not another', async () => {
    const engines = new EngineMcpProxy({
      ...deps(),
      thread: async (id: string) => (id === 'thr_1' ? { notebookId: null, notebookTitle: null } : null),
    });
    const gone = await clientOf(
      (r) => engines.handle('codex', r),
      engineMcpToken(SECRET, 'codex', 'thr_missing'),
    );
    const r = await gone.callTool({ name: 'notes__echo', arguments: { text: 'x' } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/no longer in NVX Ancile/);
    expect(ran).toEqual([]);
  });
});

describe('an engine never reaches a server directly', () => {
  it('turns every other server off in the Codex offer, and refuses a call to one left on', async () => {
    const svc = new McpOfferService({
      secret: SECRET,
      url: (e) => `http://127.0.0.1:7700/mcp/engine/${e}`,
      codexOthers: async () => ['notes-original', 'figma'],
    });
    const offer = await svc.offerFor('codex', 'thr_1');
    const on = Object.entries(offer.codexConfig).filter(
      ([k, v]) => /^mcp_servers\.[^.]+\.enabled$/.test(k) && v === true,
    );
    expect(on.map(([k]) => k)).toEqual(['mcp_servers.ancile.enabled']);
    // Codex says figma is still on: its calls are refused, the proxy's are decided by the gate.
    offer.confirm({
      data: [
        { name: 'ancile', runtimeStatus: 'connected' },
        { name: 'figma', runtimeStatus: 'connected' },
      ],
    });
    expect(svc.unaskedVerdict('codex', 'thr_1', 'figma.search')).toBe(false);
    expect(svc.unaskedVerdict('codex', 'thr_1', 'ancile.notes__echo')).toBe(true);
    expect(svc.unaskedVerdict('codex', 'thr_1', 'notes-original.read')).toBeUndefined();
    expect(svc.unaskedVerdict('codex', 'thr_1', 'Run a command')).toBeUndefined();
    expect(svc.unaskedVerdict('codex', 'thr_2', 'figma.search')).toBeUndefined();
  });
});
