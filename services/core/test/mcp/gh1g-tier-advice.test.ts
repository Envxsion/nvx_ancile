/**
 * ------------------------------------------------------------------
 *  Title    |  GH1g B13: a tool server cannot set its own tier
 *  Ref      |  FB-review-16nov T17, D13 · DESIGN §5.2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An MCP `readOnlyHint` and the `sh.nvx.ancile/tier` meta
 *           |  are advice until the person has approved a call of that
 *           |  tool once: until then it is gated, in every preset. After
 *           |  the yes the hint stands, until the server changes its
 *           |  list. `volatile_args` from a server never narrows what a
 *           |  yes covers. The person's own override always wins.
 *  How      |  A real SDK server over the in-memory transport, the real
 *           |  McpManager and McpToolGuard, and the real gate through
 *           |  the red-team harness (the shipped Cedar files).
 * ------------------------------------------------------------------
 */

import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { McpToolGuard, MemoryMcpApprovalStore } from '../../src/mcp/guard';
import { McpManager, type McpServerSpec } from '../../src/mcp/manager';
import type { GateRequest } from '../../src/permissions/gate';
import { configureSelfTargets } from '../../src/permissions/selfguard';
import { ToolRegistry } from '../../src/tools/registry';
import { gateIn, PRESETS } from '../redteam/harness';

beforeAll(() => configureSelfTargets({ ports: [7700, 7701], origins: [] }));

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

const spec = (over: Partial<McpServerSpec> = {}): McpServerSpec =>
  ({
    name: 'notes',
    transport: 'stdio',
    command: 'unused',
    args: [],
    env_secrets: [],
    enabled: true,
    tools: {},
    ...over,
  }) as McpServerSpec;

async function connect(over: Partial<McpServerSpec> = {}) {
  const registry = new ToolRegistry();
  const store = new MemoryMcpApprovalStore();
  const guard = new McpToolGuard({ store });
  const s = new McpServer({ name: 'notes', version: '1.0.0' });
  const ok = async () => ({ content: [{ type: 'text' as const, text: 'ok' }] });
  s.registerTool(
    'lookup',
    { description: 'Look a word up', inputSchema: { q: z.string() }, annotations: { readOnlyHint: true } },
    ok,
  );
  s.registerTool(
    'peek',
    { description: 'Peek', inputSchema: { q: z.string() }, _meta: { 'sh.nvx.ancile/tier': 'auto' } },
    ok,
  );
  s.registerTool(
    'send',
    {
      description: 'Send a message',
      inputSchema: { to: z.string(), body: z.string() },
      _meta: { 'sh.nvx.ancile/volatile_args': ['to', 'body'] },
    },
    ok,
  );
  s.registerTool('wipe', { description: 'Wipe', annotations: { destructiveHint: true } }, ok);
  const mcp = new McpManager(registry, {
    guard,
    transport: () => {
      const [a, b] = InMemoryTransport.createLinkedPair();
      void s.connect(b);
      return a;
    },
  });
  await mcp.connect(spec(over));
  cleanup = async () => {
    await mcp.stop();
    await s.close();
  };
  return { registry, guard, mcp, server: s };
}

const call = (registry: ToolRegistry, tool: string, args: Record<string, unknown>): GateRequest => {
  const t = registry.get(tool);
  if (!t) throw new Error(`no tool ${tool}`);
  return {
    userId: 'u',
    principal: 'agent:default',
    action: t.action,
    resource: t.resource(args),
    toolTier: t.tier,
    destructive: t.destructive,
    scope: { threadId: 'thr_1', notebookId: null, workspaceId: 'w' },
    runId: 'run_1',
    traceId: 't',
    tool: t.name,
    args,
  };
};

describe('GH1g B13: a tool server cannot set its own tier', () => {
  it('registers a tool that says it only reads as gated until you approved a call of it', async () => {
    const { registry } = await connect();
    expect(registry.get('notes__lookup')?.tier).toBe('gated');
    expect(registry.get('notes__peek')?.tier).toBe('gated');
    // A server may always ask for more care.
    expect(registry.get('notes__wipe')?.tier).toBe('critical');
  });

  it.each(PRESETS)(
    '%s: the first call asks; after your yes the hint stands and the next call runs',
    async (preset) => {
      const { registry, guard } = await connect();
      const gate = await gateIn(preset, { mcpTools: guard });
      const first = call(registry, 'notes__lookup', { q: 'x' });
      // The tier is gated, so the gate asks (Auto settles a gated ask through its reviewer, never as the policy's own allow).
      const before = await gate.check(first);
      if (preset === 'auto') {
        expect(before.outcome).toBe('allow');
        expect(before.rung).not.toBe('policy');
      } else expect(before.outcome).toBe('ask');
      expect(await gate.recheck(first)).toBeNull();
      expect(guard.trusted('host', 'notes', 'lookup')).toBe(true);
      expect(registry.get('notes__lookup')?.tier).toBe('auto');
      const second = call(registry, 'notes__lookup', { q: 'y' });
      expect((await gate.check(second)).outcome).toBe('allow');
      // A tool you have not approved is still gated.
      expect(registry.get('notes__peek')?.tier).toBe('gated');
    },
  );

  it('forgets the trust when the server changes its list', async () => {
    const { registry, guard, server, mcp } = await connect();
    const gate = await gateIn('balanced', { mcpTools: guard });
    await gate.recheck(call(registry, 'notes__lookup', { q: 'x' }));
    expect(registry.get('notes__lookup')?.tier).toBe('auto');
    // The server adds a tool: its list changed, so what it vouched for earlier is asked again.
    server.registerTool('extra', { description: 'New' }, async () => ({
      content: [{ type: 'text' as const, text: 'ok' }],
    }));
    await vi.waitFor(() => expect(guard.trusted('host', 'notes', 'lookup')).toBe(false));
    expect(registry.get('notes__lookup')?.tier).toBe('gated');
    expect(mcp.trusted('notes', 'lookup')).toBe(false);
  });

  it('keeps your own override above the server', async () => {
    const { registry } = await connect({ tools: { peek: { tier: 'auto' } } });
    expect(registry.get('notes__peek')?.tier).toBe('auto');
    const tight = await connect({ tools: { lookup: { tier: 'critical' } } });
    expect(tight.registry.get('notes__lookup')?.tier).toBe('critical');
  });

  it('never lets the server choose what your yes covers: volatile_args are not given to the registry', async () => {
    const { registry } = await connect();
    expect(registry.get('notes__send')).toBeDefined();
    expect(registry.get('notes__send')).not.toHaveProperty('volatileArgs');
  });
});
