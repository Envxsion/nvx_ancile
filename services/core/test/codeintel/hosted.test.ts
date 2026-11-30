/**
 * CD1a: the code tools reach the lab and Claude Code threads over Ancile's MCP server, with the notebook's project
 * folder filled in (those callers hold a notebook, not its folder), after the permission gate has been asked on the
 * real file. The lab sees the code tools and still no other built-in; a Claude Code thread of a notebook with no
 * project folder is told so. Real endpoints, a real child process (the fake language server).
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeMcpEndpoint, threadToken } from '../../src/claudecode/mcp-server';
import { LspManager } from '../../src/codeintel/manager';
import { CodeIntel } from '../../src/codeintel/service';
import { codeTools } from '../../src/codeintel/tools';
import { OwnedProcesses } from '../../src/guard/strays';
import { LabPasses } from '../../src/lab/hosted';
import { LabMcpEndpoint } from '../../src/lab/mcp-server';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { fsTools, Workspace } from '../../src/tools/builtin/fs';
import { ToolRegistry, type ToolScope } from '../../src/tools/registry';

const FAKE = fileURLToPath(new URL('./fake-lsp.mjs', import.meta.url));
const LAB_TOKEN = 'lab-token-'.padEnd(40, 'x');
const CLAUDE_SECRET = 'k'.repeat(43);

let base: string;
let proj: string;
let manager: LspManager | undefined;
const cleanups: (() => Promise<void>)[] = [];

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1a-hosted-')));
  proj = join(base, 'proj');
  mkdirSync(join(proj, 'src'), { recursive: true });
  writeFileSync(join(proj, 'src', 'a.ts'), 'export function greet(name) {\n  return name;\n}\n');
  writeFileSync(join(proj, 'src', 'b.ts'), 'import { greet } from "./a";\ngreet("b");\n');
});
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
  await manager?.stopAll();
  await rm(base, { recursive: true, force: true });
});

/** The registry the way main.ts builds it: file tools, then the code tools with `scoped` finding the project. */
function registryWith(projectOf: (notebookId: string) => { dir: string; roots: string[] } | null) {
  manager = new LspManager({
    programs: async () => ({ command: process.execPath, args: [FAKE] }),
    enabled: () => true,
    owned: new OwnedProcesses(),
    requestMs: 600,
    initMs: 4000,
  });
  const ws = new Workspace(join(base, 'data', 'workspace'));
  mkdirSync(ws.dir, { recursive: true });
  const find = async (scope: ToolScope | undefined) =>
    scope?.project ?? (scope?.notebookId ? projectOf(scope.notebookId) : null);
  const service = new CodeIntel({ manager, project: find, enabled: () => true });
  const registry = new ToolRegistry();
  for (const t of fsTools(ws)) registry.register(t);
  for (const t of codeTools({
    service,
    ws,
    scoped: async (s) => {
      const project = await find(s);
      return project ? { ...s, project } : s;
    },
  }))
    registry.register(t);
  return registry;
}

const textOf = (r: unknown) =>
  ((r as { content: { type: string; text?: string }[] }).content ?? []).map((c) => c.text ?? '').join('');

async function clientOf(handle: (req: Request) => Promise<Response>, url: string, token: string) {
  const client = new Client({ name: 't', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: (input, init) => handle(new Request(input, init)),
    }),
  );
  cleanups.push(() => client.close().catch(() => undefined));
  return client;
}

describe('the lab', () => {
  function lab(project: boolean) {
    const registry = registryWith((id) => (project && id === 'nbk_1' ? { dir: proj, roots: [proj] } : null));
    const endpoint = new LabMcpEndpoint({
      registry,
      gate: createGate({
        policy: new BuiltinPolicy(),
        store: new MemoryPermissionStore(),
        workspaceRoot: '/workspace',
      }),
      passes: new LabPasses(),
      token: LAB_TOKEN,
      userId: 'usr_1',
      workspaceId: 'wsp_1',
      turns: () => [{ threadId: 'thr_1', workspaceId: 'wsp_1' }],
      notebookOf: async () => 'nbk_1',
      version: 'test',
      notifyDelayMs: 5,
    });
    cleanups.push(() => endpoint.close());
    return endpoint;
  }

  it('is offered the code tools and no other built-in', async () => {
    const c = await clientOf(lab(true).handle, 'http://core.test/mcp/lab', LAB_TOKEN);
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual([
      'code_definition',
      'code_diagnostics',
      'code_hover',
      'code_open',
      'code_references',
      'code_rename',
      'code_symbols',
    ]);
    expect(names).not.toContain('fs_read');
  });

  it('answers a definition from the notebook’s project folder', async () => {
    const c = await clientOf(lab(true).handle, 'http://core.test/mcp/lab', LAB_TOKEN);
    const r = await c.callTool({
      name: 'code_definition',
      arguments: { path: 'src/b.ts', line: 2, symbol: 'greet' },
    });
    const out = JSON.parse(textOf(r)) as { source: string; items: { at: string; signature: string }[] };
    expect(out.source).toBe('language_server');
    expect(out.items[0]).toMatchObject({ at: 'src/a.ts:1', signature: 'export function greet(name) {' });
  });

  it('a rename asks first: without an approval in the bridge it does not run, and nothing is written', async () => {
    const c = await clientOf(lab(true).handle, 'http://core.test/mcp/lab', LAB_TOKEN);
    const r = await c.callTool({
      name: 'code_rename',
      arguments: { path: 'src/a.ts', line: 1, symbol: 'greet', new_name: 'welcome' },
    });
    expect((r as { isError?: boolean }).isError).toBe(true);
    expect(textOf(r)).toMatch(/needs your approval/);
    expect(readFileSyncText('src/a.ts')).toContain('function greet');
  });

  it('says plainly when the notebook has no project folder', async () => {
    const c = await clientOf(lab(false).handle, 'http://core.test/mcp/lab', LAB_TOKEN);
    const r = await c.callTool({ name: 'code_symbols', arguments: { path: 'src/a.ts' } });
    expect((r as { isError?: boolean }).isError).toBe(true);
    expect(textOf(r)).toMatch(/no project folder/);
  });
});

describe('Claude Code', () => {
  function claude(project: boolean) {
    const registry = registryWith((id) => (project && id === 'nbk_1' ? { dir: proj, roots: [proj] } : null));
    const endpoint = new ClaudeMcpEndpoint({
      secret: CLAUDE_SECRET,
      registry,
      gate: createGate({
        policy: new BuiltinPolicy(),
        store: new MemoryPermissionStore(),
        workspaceRoot: '/workspace',
      }),
      passes: new LabPasses(),
      userId: 'usr_1',
      workspaceId: 'wsp_1',
      version: 'test',
      thread: async (id) => (id === 'thr_1' ? { notebookId: 'nbk_1', notebookTitle: 'app' } : null),
      search: async () => ({ hits: [] }) as never,
      notebookSources: async () => [],
      sourceList: async () => [] as never,
      sourceContent: async () => ({ markdown: '' }),
      memorySearch: async () => [],
      sourceIdsOf: () => [],
    });
    return endpoint;
  }

  it('gets the code tools for the thread’s notebook, with its project folder filled in', async () => {
    const e = claude(true);
    const c = await clientOf(e.handle, 'http://core.test/mcp/claude', threadToken(CLAUDE_SECRET, 'thr_1'));
    expect((await c.listTools()).tools.map((t) => t.name)).toContain('code_definition');
    const r = await c.callTool({
      name: 'code_definition',
      arguments: { path: 'src/b.ts', line: 2, symbol: 'greet' },
    });
    expect(textOf(r)).toContain('src/a.ts:1');
  });

  it('is told when the notebook has no project folder', async () => {
    const e = claude(false);
    const c = await clientOf(e.handle, 'http://core.test/mcp/claude', threadToken(CLAUDE_SECRET, 'thr_1'));
    const r = await c.callTool({ name: 'code_symbols', arguments: { path: 'src/a.ts' } });
    expect(textOf(r)).toMatch(/no project folder/);
  });
});

function readFileSyncText(rel: string): string {
  return readFileSync(join(proj, rel), 'utf8');
}
