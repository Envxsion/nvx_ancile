/**
 * EH1e: the advisory check of an npx or uvx package. It warns, records, and says "Not checked" when the source
 * cannot be reached. Replies are recorded ones; nothing here calls the network.
 */
import { describe, expect, it } from 'vitest';
import {
  ADVISORY_FRESH_MS,
  ADVISORY_RETRY_MS,
  MCP_ADVISORY_SETTING,
  McpAdvisories,
  OSV_URL,
  packageOf,
} from '../../src/mcp/advisory';
import { McpManager } from '../../src/mcp/manager';
import { MemorySettings } from '../../src/settings';
import { ToolRegistry } from '../../src/tools/registry';

const stdio = (command: string, args: string[]) => ({
  name: 'srv',
  transport: 'stdio' as const,
  command,
  args,
});

describe('packageOf', () => {
  it('finds the package behind npx, bunx, pnpm dlx, yarn dlx', () => {
    expect(packageOf(stdio('npx', ['-y', '@scope/pkg@1.2.3', '--flag']))).toMatchObject({
      ecosystem: 'npm',
      name: '@scope/pkg',
      version: '1.2.3',
    });
    expect(packageOf(stdio('npx.cmd', ['--yes', 'plain-pkg']))).toMatchObject({
      name: 'plain-pkg',
      version: null,
    });
    expect(packageOf(stdio('C:\\Program Files\\nodejs\\npx.cmd', ['pkg@latest']))).toMatchObject({
      name: 'pkg',
      version: null,
    });
    expect(packageOf(stdio('bunx', ['pkg@2.0.0']))).toMatchObject({ name: 'pkg', version: '2.0.0' });
    expect(packageOf(stdio('pnpm', ['dlx', 'pkg@3.1.0']))).toMatchObject({ name: 'pkg', version: '3.1.0' });
    expect(packageOf(stdio('yarn', ['dlx', '-q', 'pkg']))).toMatchObject({ name: 'pkg' });
    expect(packageOf(stdio('npx', ['-p', 'real-pkg@1.0.0', 'bin-name']))).toMatchObject({
      name: 'real-pkg',
      version: '1.0.0',
    });
  });

  it('finds the package behind uvx, uv tool run and pipx run', () => {
    expect(packageOf(stdio('uvx', ['mcp-server-fetch']))).toMatchObject({
      ecosystem: 'PyPI',
      name: 'mcp-server-fetch',
      version: null,
    });
    expect(packageOf(stdio('uvx', ['--python', '3.12', 'Some_Pkg==1.4.0']))).toMatchObject({
      name: 'some-pkg',
      version: '1.4.0',
    });
    expect(packageOf(stdio('uvx', ['--from', 'real-pkg==2.0', 'cmd']))).toMatchObject({
      name: 'real-pkg',
      version: '2.0',
    });
    expect(packageOf(stdio('uv', ['tool', 'run', 'pkg@1.0.0']))).toMatchObject({
      name: 'pkg',
      version: '1.0.0',
    });
    expect(packageOf(stdio('pipx', ['run', 'pkg']))).toMatchObject({ name: 'pkg' });
  });

  it('is null for anything else, and "other" for a package that is not a registry name', () => {
    expect(packageOf(stdio('node', ['server.js']))).toBeNull();
    expect(packageOf({ transport: 'http' })).toBeNull();
    expect(packageOf(stdio('npx', ['-y']))).toBe('other');
    expect(packageOf(stdio('npx', ['github:owner/repo']))).toBe('other');
    expect(packageOf(stdio('uvx', ['git+https://example.test/x.git']))).toBe('other');
    expect(packageOf(stdio('npx', ['./local-dir']))).toBe('other');
  });
});

function fakeFetch(reply: (body: Record<string, unknown>) => Response | Promise<Response>) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const f = (async (input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ url: String(input), body });
    return reply(body);
  }) as typeof fetch;
  return { f, calls };
}
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

describe('the check', () => {
  const ref = { ecosystem: 'npm' as const, name: 'bad-pkg', version: '1.0.0', label: 'bad-pkg@1.0.0' };

  it('warns when the source names a malware report, and records the id', async () => {
    const { f, calls } = fakeFetch(() =>
      json({
        vulns: [
          { id: 'MAL-2025-1234', summary: 'Malicious code in bad-pkg (npm)' },
          { id: 'GHSA-aaaa', summary: 'Prototype pollution in bad-pkg' },
        ],
      }),
    );
    const a = new McpAdvisories({ settings: new MemorySettings(), fetch: f, now: () => 1_000 });
    const r = await a.check(ref);
    expect(r.state).toBe('warning');
    expect(r.items).toEqual([
      { id: 'MAL-2025-1234', summary: 'Malicious code in bad-pkg (npm)', malware: true },
    ]);
    expect(r.source).toMatch(/OSV/);
    // Only the package and version are sent.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(OSV_URL);
    expect(calls[0]?.body).toEqual({ package: { name: 'bad-pkg', ecosystem: 'npm' }, version: '1.0.0' });
  });

  it('is clear when nothing names the package, and ignores ordinary vulnerabilities', async () => {
    const { f } = fakeFetch(() => json({ vulns: [{ id: 'GHSA-xxxx', summary: 'Denial of service' }] }));
    const a = new McpAdvisories({ settings: new MemorySettings(), fetch: f });
    expect((await a.check(ref)).state).toBe('clear');
    const empty = fakeFetch(() => json({}));
    expect(
      (await new McpAdvisories({ settings: new MemorySettings(), fetch: empty.f }).check(ref)).state,
    ).toBe('clear');
  });

  it('says "not checked" when the source cannot be reached, never "clear"', async () => {
    const down = fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    const r = await new McpAdvisories({ settings: new MemorySettings(), fetch: down.f }).check(ref);
    expect(r.state).toBe('not_checked');
    expect(r.note).toMatch(/did not answer/);
    expect(r.items).toEqual([]);
    // A bad status is the same.
    const bad = fakeFetch(() => json({}, 503));
    expect((await new McpAdvisories({ settings: new MemorySettings(), fetch: bad.f }).check(ref)).state).toBe(
      'not_checked',
    );
  });
});

describe('before a server connects', () => {
  it('records the answer by server, and reuses a fresh one', async () => {
    let t = 1_000_000;
    const settings = new MemorySettings();
    const { f, calls } = fakeFetch(() => json({ vulns: [{ id: 'MAL-1', summary: 'Malicious' }] }));
    const a = new McpAdvisories({ settings, fetch: f, now: () => t });
    await a.beforeConnect(stdio('npx', ['-y', 'bad-pkg@1.0.0']));
    expect((await a.forServer('srv'))?.state).toBe('warning');
    expect(await settings.get(MCP_ADVISORY_SETTING)).toMatchObject({ srv: { label: 'bad-pkg@1.0.0' } });
    t += ADVISORY_FRESH_MS - 1;
    await a.beforeConnect(stdio('npx', ['-y', 'bad-pkg@1.0.0']));
    expect(calls).toHaveLength(1);
    t += 2;
    await a.beforeConnect(stdio('npx', ['-y', 'bad-pkg@1.0.0']));
    expect(calls).toHaveLength(2);
    // A different package is asked about at once.
    await a.beforeConnect(stdio('npx', ['-y', 'other-pkg']));
    expect(calls).toHaveLength(3);
  });

  it('asks again sooner after "not checked"', async () => {
    let t = 5_000;
    let up = false;
    const { f, calls } = fakeFetch(() => {
      if (!up) throw new TypeError('offline');
      return json({});
    });
    const a = new McpAdvisories({ settings: new MemorySettings(), fetch: f, now: () => t });
    await a.beforeConnect(stdio('uvx', ['pkg']));
    expect((await a.forServer('srv'))?.state).toBe('not_checked');
    await a.beforeConnect(stdio('uvx', ['pkg']));
    const first = calls.length;
    t += ADVISORY_RETRY_MS + 1;
    up = true;
    await a.beforeConnect(stdio('uvx', ['pkg']));
    expect(calls.length).toBeGreaterThan(first);
    expect((await a.forServer('srv'))?.state).toBe('clear');
  });

  it('records "not checked" for a package that is not from a registry, and forgets a server that stops using one', async () => {
    const { f, calls } = fakeFetch(() => json({}));
    const a = new McpAdvisories({ settings: new MemorySettings(), fetch: f });
    await a.beforeConnect(stdio('npx', ['github:owner/repo']));
    expect((await a.forServer('srv'))?.note).toMatch(/not from a public registry/);
    expect(calls).toHaveLength(0);
    await a.beforeConnect(stdio('node', ['server.js']));
    expect(await a.forServer('srv')).toBeNull();
  });

  it('does not block the connection, even when the check throws', async () => {
    const registry = new ToolRegistry();
    let connected = 0;
    const mcp = new McpManager(registry, {
      beforeConnect: async () => {
        throw new Error('the advisory source exploded');
      },
      transport: () => {
        connected++;
        throw new Error('no such command');
      },
    });
    const h = await mcp.connect({
      name: 'srv',
      transport: 'stdio',
      command: 'npx',
      args: ['pkg'],
      env_secrets: [],
      enabled: true,
      tools: {},
    } as never);
    // It got as far as trying to connect.
    expect(connected).toBe(1);
    expect(h.status).toBe('error');
    await mcp.stop();
  });
});
