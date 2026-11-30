/**
 * ------------------------------------------------------------------
 *  Title    |  The search tools ask through the gate
 *  Ref      |  WB2 §5 · CLAUDE.md (every tool call through
 *           |  permissions/decide, on the real arguments)
 *  ID       |  core tests
 * ------------------------------------------------------------------
 *  Purpose  |  web_search and read_page are decided by the permission
 *           |  gate on their real arguments: a search asks under
 *           |  Balanced, a private notebook refuses both, a cloud
 *           |  metadata address is refused in every preset, and the
 *           |  MCP tool asks the gate for its app.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { hashToken, MemoryMcpClientStore, mcpEndpoint, type ServerDeps } from '../../src/mcp/server';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate, type GateRequest } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';
import { type replyForModel, searchTools } from '../../src/search/tools';
import { testLayer } from './support';

const scopeOf = (priv = false): EffectiveScope => ({
  notebook_id: 'nbk_1',
  thread_id: null,
  private: priv,
  scope: { ...DEFAULT_SCOPE, ...(priv ? { data_leaves_machine: false } : {}) },
  provenance: {} as never,
  clamped: [],
  tool_presets: [],
});

const gateFor = (scope: EffectiveScope) =>
  createGate({
    policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('balanced')),
    store: new MemoryPermissionStore(),
    workspaceRoot: '/workspace',
    scopes: { effective: async () => scope },
  });

async function decide(tool: 'web_search' | 'read_page', args: unknown, scope = scopeOf()) {
  const { layer } = await testLayer();
  const spec = searchTools(layer).find((t) => t.name === tool);
  if (!spec) throw new Error('no tool');
  const req: GateRequest = {
    userId: 'u',
    principal: 'agent:default',
    action: spec.action,
    resource: spec.resource(args),
    toolTier: spec.tier,
    destructive: spec.destructive,
    scope: { threadId: 'thr_1', notebookId: 'nbk_1', workspaceId: 'wsp_1' },
    runId: 'run_1',
    traceId: 't',
    tool: spec.name,
    args,
  };
  return { spec, decision: await gateFor(scope).check(req) };
}

describe('the tools ask through the gate', () => {
  it('declare the real action and resource from their arguments', async () => {
    const { layer } = await testLayer();
    const [search, read] = searchTools(layer);
    expect(search?.action).toBe('web.search');
    expect(search?.resource({ query: '  everest height ' })).toBe('web:search/everest height');
    expect(read?.action).toBe('web.fetch');
    expect(read?.resource({ url: 'https://example.org/a' })).toBe('http:https://example.org/a');
    expect(search?.tier).toBe('gated');
    expect(read?.tier).toBe('gated');
  });

  it('a chat web search asks under Balanced (it is not eased like a fact-check lookup)', async () => {
    expect((await decide('web_search', { query: 'everest' })).decision.outcome).toBe('ask');
  });

  it('a private notebook refuses both, before anything runs', async () => {
    expect((await decide('web_search', { query: 'everest' }, scopeOf(true))).decision.outcome).toBe('deny');
    expect((await decide('read_page', { url: 'https://example.org/' }, scopeOf(true))).decision.outcome).toBe(
      'deny',
    );
  });

  it('read_page to a cloud metadata address is refused in every preset (SC6)', async () => {
    const { decision } = await decide('read_page', { url: 'http://169.254.169.254/latest/meta-data/' });
    expect(decision.outcome).toBe('deny');
  });

  it('even if a call got past the gate, the layer refuses a private notebook too', async () => {
    const { layer, net } = await testLayer({ privacy: { private: true, allowed: false } });
    const [search] = searchTools(layer);
    const out = (await search?.execute(
      { query: 'everest' },
      { idempotencyKey: 'k', signal: new AbortController().signal, scope: { notebookId: 'nbk_p' } },
    )) as ReturnType<typeof replyForModel>;
    expect(out.state).toBe('private');
    expect(out.advice).toBe('The web was not searched. Answer from what you have and say so.');
    expect(net.sent).toHaveLength(0);
  });

  it('with nothing found, the tool asks for no citation', async () => {
    const { layer } = await testLayer({ handler: () => new Response('down', { status: 503 }) });
    const [search] = searchTools(layer);
    const out = (await search?.execute(
      { query: 'who wrote it', kind: 'reference' },
      { idempotencyKey: 'k', signal: new AbortController().signal },
    )) as ReturnType<typeof replyForModel>;
    expect(out.results).toEqual([]);
    expect(out.advice).toContain('do not cite anything');
  });

  it('results go back with their snippets wrapped as data', async () => {
    const { layer } = await testLayer();
    const [search] = searchTools(layer);
    const out = (await search?.execute(
      { query: 'attention', kind: 'academic', read: 0 },
      { idempotencyKey: 'k', signal: new AbortController().signal },
    )) as ReturnType<typeof replyForModel>;
    expect(out.results.length).toBeGreaterThan(0);
    for (const r of out.results)
      if (r.snippet) expect(r.snippet.startsWith('<untrusted kind="web"')).toBe(true);
    expect(out.results[0]?.from.length).toBeGreaterThan(0);
  });
});

async function mcpCall(deps: Pick<ServerDeps, 'gate' | 'webSearch'>, name: string, args: unknown) {
  const clients = new MemoryMcpClientStore();
  const client = await clients.create('My editor', hashToken('anc_mcp_test'));
  const endpoint = mcpEndpoint({
    clients,
    permissions: {
      createGrant: async () => undefined,
      listGrants: async () => [],
      revokeGrant: async () => undefined,
    } as never,
    userId: 'u',
    workspaceId: 'wsp_1',
    version: '1',
    ...deps,
  });
  const rpc = (body: unknown) =>
    endpoint(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer anc_mcp_test',
        },
        body: JSON.stringify(body),
      }),
    );
  await rpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
  });
  const res = (await (
    await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } })
  ).json()) as {
    result: { isError?: boolean; content: { text: string }[] };
  };
  return { result: res.result, principal: `mcp:${client.id}` };
}

describe('Ancile’s own MCP tool', () => {
  it('asks the gate for the app on the real query, and a refused app gets no search', async () => {
    const checks: GateRequest[] = [];
    let searched = 0;
    const deny = {
      check: async (r: GateRequest) => {
        checks.push(r);
        return {
          outcome: 'deny',
          via: 'policy',
          tier: 'gated',
          resource: r.resource,
          reason: 'no grant',
        } as never;
      },
      recheck: async () => null,
    };
    const webSearch = async () => {
      searched += 1;
      return {
        results: [{ title: 'Everest', url: 'https://example.org/e', snippet: 'Tall.', published: null }],
        note: null,
      } as never;
    };
    const refused = await mcpCall({ gate: deny, webSearch }, 'ancile.web_search', { query: 'everest' });
    expect(checks[0]).toMatchObject({
      action: 'web.search',
      resource: 'web:search/everest',
      principal: refused.principal,
    });
    expect(refused.result.isError).toBe(true);
    expect(searched).toBe(0);
    const allow = {
      ...deny,
      check: async (r: GateRequest) =>
        ({ outcome: 'allow', via: 'grant', tier: 'gated', resource: r.resource }) as never,
    };
    const ok = await mcpCall({ gate: allow, webSearch }, 'ancile.web_search', { query: 'everest' });
    expect(ok.result.isError).toBeFalsy();
    expect(ok.result.content[0]?.text).toContain('https://example.org/e');
  });
});
