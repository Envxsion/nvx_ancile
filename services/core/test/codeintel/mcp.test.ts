/**
 * CD1a: code intelligence on Ancile's own MCP server (an editor or desktop assistant you connected). Through the real
 * MCP endpoint: each call asks the permission gate for the app on the tool's own action and the real file; a refused
 * app gets no answer and no language server is started; an allowed one gets the briefing as text; a notebook with no
 * project folder is told so; and there is no rename for an app (a rename writes files, and an app's grant covers
 * every file).
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LspManager } from '../../src/codeintel/manager';
import { CodeIntel } from '../../src/codeintel/service';
import { codeTools } from '../../src/codeintel/tools';
import { OwnedProcesses } from '../../src/guard/strays';
import { hashToken, MemoryMcpClientStore, mcpEndpoint } from '../../src/mcp/server';
import type { GateRequest } from '../../src/permissions/gate';
import { Workspace } from '../../src/tools/builtin/fs';
import { ToolRegistry } from '../../src/tools/registry';

const FAKE = fileURLToPath(new URL('./fake-lsp.mjs', import.meta.url));

let base: string;
let proj: string;
let log: string;
let manager: LspManager | undefined;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1a-mcp-')));
  proj = join(base, 'proj');
  mkdirSync(join(proj, 'src'), { recursive: true });
  writeFileSync(join(proj, 'src', 'a.ts'), 'export function greet(name) {\n  return name;\n}\n');
  writeFileSync(join(proj, 'src', 'b.ts'), 'import { greet } from "./a";\ngreet("b");\n');
  log = join(base, 'lsp.log');
});
afterEach(async () => {
  await manager?.stopAll();
  await rm(base, { recursive: true, force: true });
});

function endpoint(gate: (r: GateRequest) => 'allow' | 'deny', hasProject = true) {
  const checks: GateRequest[] = [];
  manager = new LspManager({
    programs: async () => ({ command: process.execPath, args: [FAKE], env: { FAKE_LSP_LOG: log } }),
    enabled: () => true,
    owned: new OwnedProcesses(),
    requestMs: 600,
    initMs: 4000,
  });
  const ws = new Workspace(join(base, 'data', 'workspace'));
  mkdirSync(ws.dir, { recursive: true });
  const registry = new ToolRegistry();
  const service = new CodeIntel({ manager, project: async (s) => s?.project ?? null, enabled: () => true });
  for (const t of codeTools({ service, ws })) registry.register(t);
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
        project: async (id) => (hasProject && id === 'nbk_1' ? { dir: proj, roots: [proj] } : null),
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
        tools: { name: string }[];
      };
    };
    return { call, checks, principal: `mcp:${client.id}` };
  });
}

describe('code intelligence for a connected app', () => {
  it('asks the gate for the app on the tool’s action and the real file, and a refused app gets nothing', async () => {
    const { call, checks, principal } = await endpoint(() => 'deny');
    const r = await call('tools/call', {
      name: 'ancile.code_definition',
      arguments: { notebook_id: 'nbk_1', path: 'src/b.ts', line: 2, symbol: 'greet' },
    });
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toMatch(/Not allowed/);
    expect(checks[0]).toMatchObject({ action: 'code.definition', principal });
    expect(checks[0]?.resource.replaceAll('\\', '/')).toMatch(/^fs:\/.*\/proj\/src\/b\.ts$/);
    // No language server was started for a refused call.
    expect(existsSync(log)).toBe(false);
  });

  it('answers an allowed call with the briefing as text', async () => {
    const { call } = await endpoint(() => 'allow');
    const r = await call('tools/call', {
      name: 'ancile.code_definition',
      arguments: { notebook_id: 'nbk_1', path: 'src/b.ts', line: 2, symbol: 'greet' },
    });
    expect(r.isError).toBeUndefined();
    const text = r.content[0]?.text ?? '';
    expect(text).toContain('src/a.ts:1');
    expect(text).toContain('export function greet(name) {');
    expect(text).toMatch(/open more: src\/a\.ts#L1-L\d+/);
  });

  it('lists errors as text, and a path outside the folder is a plain refusal', async () => {
    writeFileSync(join(proj, 'src', 'e.ts'), 'const y: number = "s"; // ERROR: wrong type\n');
    const { call } = await endpoint(() => 'allow');
    const d = await call('tools/call', {
      name: 'ancile.code_diagnostics',
      arguments: { notebook_id: 'nbk_1', path: 'src/e.ts' },
    });
    expect(d.content[0]?.text).toMatch(/1 errors, 0 warnings/);
    expect(d.content[0]?.text).toContain('src/e.ts:1:1  error: wrong type');
    const out = await call('tools/call', {
      name: 'ancile.code_definition',
      arguments: { notebook_id: 'nbk_1', path: '../x.ts', line: 1, symbol: 'x' },
    });
    expect(out.isError).toBe(true);
    expect(out.content[0]?.text).toMatch(/outside the notebook’s project folder/);
  });

  it('tells an app a notebook with no project folder has no code to look at', async () => {
    const { call } = await endpoint(() => 'allow', false);
    const r = await call('tools/call', {
      name: 'ancile.code_symbols',
      arguments: { notebook_id: 'nbk_1', path: 'src/a.ts' },
    });
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toMatch(/no project folder/);
  });

  it('offers seven read tools and no rename or rewrite', async () => {
    const { call } = await endpoint(() => 'allow');
    const list = await call('tools/list', {});
    const names = list.tools.map((t) => t.name).filter((n) => n.startsWith('ancile.code_'));
    expect(names.sort()).toEqual([
      'ancile.code_definition',
      'ancile.code_diagnostics',
      'ancile.code_hover',
      'ancile.code_open',
      'ancile.code_references',
      'ancile.code_search_structure',
      'ancile.code_symbols',
    ]);
  });
});
