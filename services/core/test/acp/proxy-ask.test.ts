/**
 * EH1f: an engine's call to the MCP proxy that the gate asks about raises the same approval card any other ask
 * raises, and the call is held open until it is answered. A yes runs the tool; a no answers the engine with a plain
 * refusal and the tool never runs; no answer in time refuses and withdraws the card. One card and one decision on the
 * ledger, whichever way. The live layer, the proxy and the gate are real; the engine is a fake that only holds its
 * turn open (fake-agent.mjs "hang"); the hosted tool is a stub. No engine runs.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { SearchResponse } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GEMINI } from '../../src/acp/catalog';
import { AcpLive } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import type { Located } from '../../src/claudecode/cli';
import { LabPasses } from '../../src/lab/hosted';
import { EngineMcpProxy, engineMcpToken } from '../../src/mcp/engine-proxy';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import type { RunContext } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { ToolRegistry } from '../../src/tools/registry';

const FAKE = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));
const WS = 'wsp_01TESTWORKSPACE000000000000';
const SECRET = 'q'.repeat(43);

let dir: string;
let perms: MemoryPermissionStore;
let live: AcpLive;
let proxy: EngineMcpProxy;
let ran: string[];
let proxyAskMs: number | undefined;
const closers: (() => Promise<void>)[] = [];

async function setup() {
  const threads = new MemoryThreadRepo();
  const runs = new MemoryRunStore();
  const events = new MemoryRunEventLog();
  perms = new MemoryPermissionStore();
  const located: Located = { path: FAKE, cmd: process.execPath, prefix: [FAKE, 'hang'] };
  const registry = new EngineRegistry({
    state: new MemoryEngineState(),
    dir: join(dir, 'engines'),
    overrides: { gemini: located },
    spawn: async () => ({ code: 0, stdout: `${GEMINI.pin}\n`, stderr: '', timedOut: false }),
    ttlMs: 0,
  });
  const gateFor = (root: string) =>
    createGate({
      policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('balanced'), true),
      store: perms,
      workspaceRoot: root,
    });
  live = new AcpLive({
    workspaceId: WS,
    userId: 'usr_1',
    registry,
    threads,
    runs,
    events,
    worker: { kick: () => undefined },
    permissions: perms,
    gateFor,
    folderFor: async () => dir,
    stopGraceMs: 200,
    idleCloseMs: 60_000,
    ...(proxyAskMs !== undefined && { proxyAskMs }),
  });
  const tools = new ToolRegistry();
  tools.register({
    name: 'notes__echo',
    description: 'Echo',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
    action: 'mcp.notes.echo',
    tier: 'gated',
    destructive: false,
    source: { kind: 'mcp', server: 'notes' },
    resource: () => 'mcp:notes/echo',
    execute: async (args) => {
      ran.push(String((args as { text: string }).text));
      return `echo: ${(args as { text: string }).text}`;
    },
  });
  proxy = new EngineMcpProxy({
    secret: SECRET,
    registry: tools,
    gate: gateFor(dir),
    passes: new LabPasses(),
    userId: 'usr_1',
    workspaceId: WS,
    version: 'test',
    thread: async () => ({ notebookId: null, notebookTitle: null }),
    search: async () => ({ hits: [] }) as unknown as SearchResponse,
    notebookSources: async () => [],
    sourceContent: async () => ({ markdown: '' }),
    ask: (engine, threadId, a) =>
      live.askProxied(threadId, {
        engine,
        name: a.name,
        input: a.args,
        action: a.action,
        decision: a.decision,
        recheck: a.recheck,
        signal: a.signal,
      }),
  });
  await threads.createThread({
    id: 'thr_1',
    workspace_id: WS,
    title: 'A Gemini thread',
    notebook_id: null,
    settings: { model: 'acp/gemini' },
  });
  await registry.acceptTerms('gemini');
  // A turn that stays open (the fake waits to be cancelled), so there is a turn to ask about.
  const sent = await live.send('thr_1', { engineId: 'gemini', text: 'Go', idempotency_key: 'k1' });
  const run = (await runs.get(sent.run_id)) as NonNullable<Awaited<ReturnType<typeof runs.get>>>;
  const ctx: RunContext = {
    run,
    events,
    signal: new AbortController().signal,
    checkpoint: async () => undefined,
    once: async (_seq, _kind, _input, effect) => effect(),
  };
  const turn = live.handler().execute(ctx);
  // Wait until the engine is up and the turn is open.
  for (let i = 0; i < 600 && !live.capabilitiesOf('thr_1'); i++) await new Promise((r) => setTimeout(r, 10));
  return { turn };
}

async function engineClient(engine = 'gemini', threadId = 'thr_1') {
  const transport = new StreamableHTTPClientTransport(new URL('http://core.test/mcp/engine/x'), {
    requestInit: { headers: { authorization: `Bearer ${engineMcpToken(SECRET, engine, threadId)}` } },
    fetch: (input, init) => proxy.handle(engine, new Request(input, init)),
  });
  const client = new Client({ name: 'engine', version: '1.0.0' });
  await client.connect(transport);
  closers.push(() => client.close().catch(() => undefined));
  return client;
}
const textOf = (r: unknown) =>
  ((r as { content: { text?: string }[] }).content ?? []).map((c) => c.text ?? '').join('');

async function pending() {
  for (let i = 0; i < 400; i++) {
    const a = (await perms.pendingApprovals())[0];
    if (a) return a;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('no approval was raised');
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-proxy-ask-'));
  ran = [];
  proxyAskMs = undefined;
});

afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  live?.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('an engine’s call to the proxy that the gate asks about', () => {
  it('raises one card, holds the call, and runs it on a yes', async () => {
    await setup();
    const client = await engineClient();
    const call = client.callTool({ name: 'notes__echo', arguments: { text: 'hello' } });
    const card = await pending();
    // The same card an engine's own ask raises: the tool, its real arguments, the engine as principal.
    expect(card).toMatchObject({
      principal: 'agent:acp:gemini',
      tool: 'notes__echo',
      action: 'mcp.notes.echo',
      thread_id: 'thr_1',
    });
    expect(card.args).toEqual({ text: 'hello' });
    expect(ran).toEqual([]);
    await perms.resolveApproval(card.id, { status: 'approved' });
    expect(await live.resolved(card, 'approved')).toBe(true);
    expect(textOf(await call)).toBe('echo: hello');
    expect(ran).toEqual(['hello']);
    // One card, one decision on the ledger for this call: the approval is the record of the ask and its answer,
    // and nothing else is recorded behind the person's back (an ask is not an automatic decision).
    expect(await perms.pendingApprovals()).toHaveLength(0);
    expect(await perms.approvalsForRun(card.run_id as string)).toHaveLength(1);
    expect((await perms.getApproval(card.id))?.status).toBe('approved');
    expect((await perms.listDecisions()).filter((d) => d.action === 'mcp.notes.echo')).toEqual([]);
  });

  it('answers the engine with a plain refusal on a no, and the tool never runs', async () => {
    await setup();
    const client = await engineClient();
    const call = client.callTool({ name: 'notes__echo', arguments: { text: 'no thanks' } });
    const card = await pending();
    await perms.resolveApproval(card.id, { status: 'denied' });
    await live.resolved(card, 'denied', 'Not this one');
    const r = await call;
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe('notes__echo was not run: Not this one.');
    expect(ran).toEqual([]);
    expect(await perms.approvalsForRun(card.run_id as string)).toHaveLength(1);
    expect((await perms.getApproval(card.id))?.status).toBe('denied');
  });

  it('refuses when nobody answers in time, and takes the card back', async () => {
    proxyAskMs = 120;
    await setup();
    const client = await engineClient();
    const call = client.callTool({ name: 'notes__echo', arguments: { text: 'late' } });
    const card = await pending();
    const r = await call;
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/Nobody answered in time/);
    expect(ran).toEqual([]);
    expect(await perms.pendingApprovals()).toHaveLength(0);
    expect(await perms.approvalsForRun(card.run_id as string)).toHaveLength(1);
    expect((await perms.getApproval(card.id))?.status).toBe('expired');
  });

  it('refuses when there is no turn to ask about (the engine is not running one)', async () => {
    await setup();
    live.stop();
    const client = await engineClient();
    const r = await client.callTool({ name: 'notes__echo', arguments: { text: 'orphan' } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/no turn in progress/);
    expect(await perms.pendingApprovals()).toHaveLength(0);
  });

  it('is the engine’s own thread only: a token for another engine cannot raise a card for this one', async () => {
    await setup();
    const other = await engineClient('codex', 'thr_1');
    const r = await other.callTool({ name: 'notes__echo', arguments: { text: 'x' } });
    // Codex has no open turn on this thread, so there is nobody to ask and nothing is raised.
    expect(r.isError).toBe(true);
    expect(await perms.pendingApprovals()).toHaveLength(0);
  });
});
