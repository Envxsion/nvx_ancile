/**
 * AV1 (changed by GH1g B13): an MCP server can say which of a tool's arguments are new on every try (a timestamp, a request id)
 * with `sh.nvx.ancile/volatile_args` in the tool's _meta. Those are left out of what an approval is bound to.
 * Nothing is left out by default, junk in the list is ignored, and because Ancile's own _meta is part of the
 * tool's fingerprint, a server cannot widen the list after you approved its tools without being noticed.
 */
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { toolHashV2 } from '../../src/mcp/fingerprint';
import { McpManager, type McpServerSpec } from '../../src/mcp/manager';
import { hashArgs } from '../../src/permissions/argsHash';
import { ToolRegistry } from '../../src/tools/registry';

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

const spec = {
  name: 'mail',
  transport: 'stdio',
  command: 'unused',
  args: [],
  env_secrets: [],
  enabled: true,
  tools: {},
} as unknown as McpServerSpec;

async function connect(meta: Record<string, unknown> | undefined) {
  const registry = new ToolRegistry();
  const server = new McpServer({ name: 'mail', version: '1.0.0' });
  server.registerTool('send', { description: 'Send a message', ...(meta && { _meta: meta }) }, async () => ({
    content: [{ type: 'text', text: 'sent' }],
  }));
  const mcp = new McpManager(registry, {
    transport: () => {
      const [a, b] = InMemoryTransport.createLinkedPair();
      void server.connect(b);
      return a;
    },
  });
  await mcp.connect(spec);
  cleanup = async () => {
    await mcp.stop();
    await server.close();
  };
  return registry;
}

describe('volatile arguments from an MCP server', () => {
  // GH1g B13: a server cannot choose what a person's yes covers. What it lists is read (and fingerprinted, so a
  // change is noticed) but never given to the registry, so every argument stays part of the approval.
  it('never reach the tool: the server does not choose what an approval covers', async () => {
    const registry = await connect({ 'sh.nvx.ancile/volatile_args': ['requested_at', 'meta.id'] });
    expect(registry.get('mail__send')).toBeDefined();
    expect(registry.get('mail__send')).not.toHaveProperty('volatileArgs');
  });

  it('are absent when the server says nothing, so every argument is part of the approval', async () => {
    const registry = await connect(undefined);
    expect(registry.get('mail__send')).toBeDefined();
    expect(registry.get('mail__send')).not.toHaveProperty('volatileArgs');
    const other = await connect({ 'sh.nvx.ancile/tier': 'gated' });
    expect(other.get('mail__send')).not.toHaveProperty('volatileArgs');
  });

  it('make two tries that differ in a field the server named two different calls', async () => {
    const registry = await connect({ 'sh.nvx.ancile/volatile_args': ['requested_at', 'to'] });
    const volatile = registry.get('mail__send')?.volatileArgs;
    expect(hashArgs({ to: 'a', requested_at: 1 }, volatile)).not.toBe(
      hashArgs({ to: 'a', requested_at: 2 }, volatile),
    );
    expect(hashArgs({ to: 'b', requested_at: 1 }, volatile)).not.toBe(
      hashArgs({ to: 'a', requested_at: 1 }, volatile),
    );
  });

  it('are still how a tool of our own (a built-in) leaves out a timeout', () => {
    expect(hashArgs({ command: 'x', timeout_s: 1 }, ['timeout_s'])).toBe(
      hashArgs({ command: 'x', timeout_s: 2 }, ['timeout_s']),
    );
  });

  it('cannot be widened after approval without changing the tool’s fingerprint', () => {
    const base = {
      name: 'send',
      description: 'Send',
      meta: { 'sh.nvx.ancile/volatile_args': ['requested_at'] },
    };
    expect(toolHashV2({ ...base, meta: { 'sh.nvx.ancile/volatile_args': ['requested_at', 'to'] } })).not.toBe(
      toolHashV2(base),
    );
    expect(toolHashV2({ ...base, meta: undefined })).not.toBe(toolHashV2(base));
  });
});
