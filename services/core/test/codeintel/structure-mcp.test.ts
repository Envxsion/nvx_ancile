/**
 * CD1b item 4: search by structure on Ancile's own MCP server (an editor or desktop assistant you connected).
 * Through the real MCP endpoint, as for the code tools: each call asks the permission gate for the app on the tool's
 * own action and the real folder; a refused app gets no answer and ast-grep is never started; an allowed one gets the
 * briefing as text with what each `$NAME` stood for; ast-grep off is a plain sentence; and there is no rewrite for an
 * app (a rewrite writes files, and an app's grant covers every file).
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StructureCode } from '../../src/codeintel/structure';
import { structureTools } from '../../src/codeintel/structure-tools';
import { hashToken, MemoryMcpClientStore, mcpEndpoint } from '../../src/mcp/server';
import type { GateRequest } from '../../src/permissions/gate';
import { Workspace } from '../../src/tools/builtin/fs';
import { ToolRegistry } from '../../src/tools/registry';

const FAKE = fileURLToPath(new URL('./fake-astgrep.mjs', import.meta.url));

let base: string;
let proj: string;
let log: string;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1b-mcp-')));
  proj = join(base, 'proj');
  mkdirSync(join(proj, 'src'), { recursive: true });
  writeFileSync(join(proj, 'src', 'a.ts'), 'export function run(x) {\n  console.log(x);\n}\n');
  writeFileSync(join(proj, 'src', 'b.ts'), 'foo(a, b);\nconsole.log(count);\n');
  log = join(base, 'sg.log');
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

function endpoint(
  gate: (r: GateRequest) => 'allow' | 'deny',
  o: { hasProject?: boolean; on?: boolean } = {},
) {
  const checks: GateRequest[] = [];
  const ws = new Workspace(join(base, 'data', 'workspace'));
  mkdirSync(ws.dir, { recursive: true });
  const registry = new ToolRegistry();
  const structure = new StructureCode({
    program: async () =>
      o.on === false ? null : { command: process.execPath, args: [FAKE], env: { FAKE_ASTGREP_LOG: log } },
    project: async (s) => s?.project ?? null,
    workDir: join(base, 'data', 'astgrep'),
    owned: { track: () => undefined, endOwner: () => undefined },
  });
  for (const t of structureTools({ structure, ws })) registry.register(t);
  const clients = new MemoryMcpClientStore();
  return clients.create('My editor', hashToken('anc_mcp_test')).then((client) => {
    const ep = mcpEndpoint({
      clients,
      gate: {
        check: async (r: GateRequest) => {
          checks.push(r);
          return gate(r) === 'allow'
            ? ({ outcome: 'allow', via: 'grant', tier: 'auto', resource: r.resource } as never)
            : ({
                outcome: 'deny',
                via: 'policy',
                tier: 'auto',
                resource: r.resource,
                reason: 'no grant',
              } as never);
        },
        recheck: async () => null,
      },
      permissions: {
        createGrant: async () => undefined,
        listGrants: async () => [],
        revokeGrant: async () => undefined,
      } as never,
      userId: 'u',
      workspaceId: 'wsp_1',
      version: '1',
      code: {
        registry,
        workspaceId: 'wsp_1',
        project: async (id) =>
          o.hasProject !== false && id === 'nbk_1' ? { dir: proj, roots: [proj] } : null,
      },
    });
    const rpc = (body: unknown) =>
      ep(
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
    const call = async (method: string, params: unknown) => {
      await rpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
      });
      return ((await (await rpc({ jsonrpc: '2.0', id: 2, method, params })).json()) as { result: never })
        .result as {
        isError?: boolean;
        content: { text: string }[];
        tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[];
      };
    };
    return { call, checks, principal: `mcp:${client.id}` };
  });
}

const search = (extra: Record<string, unknown> = {}) => ({
  name: 'ancile.code_search_structure',
  arguments: { notebook_id: 'nbk_1', pattern: 'console.log($A)', language: 'ts', ...extra },
});

describe('search by structure for a connected app', () => {
  it('asks the gate for the app on the tool’s action and the real folder, and a refused app gets nothing', async () => {
    const { call, checks, principal } = await endpoint(() => 'deny');
    const r = await call('tools/call', search());
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toMatch(/Not allowed/);
    expect(checks[0]).toMatchObject({ action: 'code.search_structure', principal });
    expect(checks[0]?.resource.replaceAll('\\', '/')).toMatch(/^fs:\/.*\/proj$/);
    // ast-grep was not started for a refused call.
    expect(existsSync(log)).toBe(false);
  });

  it('answers an allowed call with the briefing as text, captures included', async () => {
    const { call } = await endpoint(() => 'allow');
    const r = await call('tools/call', search());
    expect(r.isError).toBeUndefined();
    const text = r.content[0]?.text ?? '';
    expect(text).toContain('src/a.ts:2');
    expect(text).toContain('src/b.ts:2');
    expect(text).toContain('$A = x');
    expect(text).toMatch(/open more: src\/a\.ts#L2-L2/);
  });

  it('takes a path, and refuses one outside the folder as a plain sentence', async () => {
    const { call } = await endpoint(() => 'allow');
    const one = await call('tools/call', search({ path: 'src/b.ts' }));
    expect(one.content[0]?.text).toContain('src/b.ts:2');
    expect(one.content[0]?.text).not.toContain('src/a.ts');
    const out = await call('tools/call', search({ path: '../elsewhere' }));
    expect(out.isError).toBe(true);
    expect(out.content[0]?.text).toMatch(/outside the notebook’s project folder/);
  });

  it('says plainly when ast-grep is not turned on, and when the notebook has no project folder', async () => {
    const off = await endpoint(() => 'allow', { on: false });
    const a = await off.call('tools/call', search());
    expect(a.isError).toBe(true);
    expect(a.content[0]?.text).toMatch(/not turned on/);
    const none = await endpoint(() => 'allow', { hasProject: false });
    const b = await none.call('tools/call', search());
    expect(b.isError).toBe(true);
    expect(b.content[0]?.text).toMatch(/no project folder/);
  });

  it('offers the search and no rewrite', async () => {
    const { call } = await endpoint(() => 'allow');
    const list = await call('tools/list', {});
    const names = list.tools.map((t) => t.name).filter((n) => n.startsWith('ancile.code_'));
    expect(names).toContain('ancile.code_search_structure');
    expect(names.some((n) => /rewrite|rename/.test(n))).toBe(false);
    const t = list.tools.find((x) => x.name === 'ancile.code_search_structure');
    expect(Object.keys(t?.inputSchema.properties ?? {}).sort()).toEqual([
      'language',
      'limit',
      'notebook_id',
      'path',
      'pattern',
    ]);
  });
});
