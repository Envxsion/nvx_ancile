/**
 * CD1b item 4: the structure tools reach the lab and Claude Code threads over Ancile's MCP server, with the notebook's
 * project folder filled in (those callers hold a notebook, not its folder), after the permission gate has been asked.
 * The lab is offered the two tools and still no other built-in; a search answers from the notebook's project folder; a
 * rewrite asks first (without an approval in the bridge it does not run and nothing is written), in the lab and in a
 * Claude Code thread alike. Real endpoints and a real child process (the fake ast-grep).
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
import { StructureCode } from '../../src/codeintel/structure';
import { structureTools } from '../../src/codeintel/structure-tools';
import { LabPasses } from '../../src/lab/hosted';
import { LabMcpEndpoint } from '../../src/lab/mcp-server';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { fsTools, Workspace } from '../../src/tools/builtin/fs';
import { ToolRegistry, type ToolScope } from '../../src/tools/registry';

const FAKE = fileURLToPath(new URL('./fake-astgrep.mjs', import.meta.url));
const LAB_TOKEN = 'lab-token-'.padEnd(40, 'x');
const CLAUDE_SECRET = 'k'.repeat(43);
const A = 'export function run(x) {\n  console.log(x);\n}\n';

let base: string;
let proj: string;
const cleanups: (() => Promise<void>)[] = [];

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1b-hosted-')));
  proj = join(base, 'proj');
  mkdirSync(join(proj, 'src'), { recursive: true });
  writeFileSync(join(proj, 'src', 'a.ts'), A);
});
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
  await rm(base, { recursive: true, force: true });
});

/** The registry the way main.ts builds it: file tools, then the structure tools with `scoped` finding the project. */
function registryWith(projectOf: (notebookId: string) => { dir: string; roots: string[] } | null) {
  const ws = new Workspace(join(base, 'data', 'workspace'));
  mkdirSync(ws.dir, { recursive: true });
  const find = async (scope: ToolScope | undefined) =>
    scope?.project ?? (scope?.notebookId ? projectOf(scope.notebookId) : null);
  const structure = new StructureCode({
    program: async () => ({ command: process.execPath, args: [FAKE] }),
    project: find,
    workDir: join(base, 'data', 'astgrep'),
    owned: { track: () => undefined, endOwner: () => undefined },
  });
  const registry = new ToolRegistry();
  for (const t of fsTools(ws)) registry.register(t);
  for (const t of structureTools({
    structure,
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

const gate = () =>
  createGate({
    policy: new BuiltinPolicy(),
    store: new MemoryPermissionStore(),
    workspaceRoot: '/workspace',
  });
const rewrite = { pattern: 'console.log($A)', replacement: 'log($A)', language: 'ts' };

describe('the lab', () => {
  function lab(project: boolean) {
    const registry = registryWith((id) => (project && id === 'nbk_1' ? { dir: proj, roots: [proj] } : null));
    const endpoint = new LabMcpEndpoint({
      registry,
      gate: gate(),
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

  it('is offered the two structure tools and no other built-in', async () => {
    const c = await clientOf(lab(true).handle, 'http://core.test/mcp/lab', LAB_TOKEN);
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(['code_rewrite', 'code_search_structure']);
  });

  it('finds code by its shape in the notebook’s project folder', async () => {
    const c = await clientOf(lab(true).handle, 'http://core.test/mcp/lab', LAB_TOKEN);
    const r = await c.callTool({
      name: 'code_search_structure',
      arguments: { pattern: 'console.log($A)', language: 'ts' },
    });
    const out = JSON.parse(textOf(r)) as {
      source: string;
      items: { at: string; captures: { name: string; text: string }[] }[];
    };
    expect(out.source).toBe('ast_grep');
    expect(out.items[0]?.at).toBe('src/a.ts:2');
    expect(out.items[0]?.captures[0]).toMatchObject({ name: 'A', text: 'x' });
  });

  it('a rewrite asks first: without an approval in the bridge it does not run, and nothing is written', async () => {
    const c = await clientOf(lab(true).handle, 'http://core.test/mcp/lab', LAB_TOKEN);
    const r = await c.callTool({ name: 'code_rewrite', arguments: rewrite });
    expect((r as { isError?: boolean }).isError).toBe(true);
    expect(textOf(r)).toMatch(/needs your approval/);
    expect(readFileSync(join(proj, 'src', 'a.ts'), 'utf8')).toBe(A);
  });

  it('says plainly when the notebook has no project folder', async () => {
    const c = await clientOf(lab(false).handle, 'http://core.test/mcp/lab', LAB_TOKEN);
    const r = await c.callTool({
      name: 'code_search_structure',
      arguments: { pattern: 'console.log($A)', language: 'ts' },
    });
    expect((r as { isError?: boolean }).isError).toBe(true);
    expect(textOf(r)).toMatch(/no project folder/);
  });
});

describe('Claude Code', () => {
  function claude(project: boolean) {
    const registry = registryWith((id) => (project && id === 'nbk_1' ? { dir: proj, roots: [proj] } : null));
    return new ClaudeMcpEndpoint({
      secret: CLAUDE_SECRET,
      registry,
      gate: gate(),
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
  }

  it('gets both tools for the thread’s notebook, finds code, and a rewrite asks first', async () => {
    const e = claude(true);
    const c = await clientOf(e.handle, 'http://core.test/mcp/claude', threadToken(CLAUDE_SECRET, 'thr_1'));
    const names = (await c.listTools()).tools.map((t) => t.name);
    expect(names).toContain('code_search_structure');
    expect(names).toContain('code_rewrite');
    const found = await c.callTool({
      name: 'code_search_structure',
      arguments: { pattern: 'console.log($A)', language: 'ts' },
    });
    expect(textOf(found)).toContain('src/a.ts:2');
    const r = await c.callTool({ name: 'code_rewrite', arguments: rewrite });
    expect((r as { isError?: boolean }).isError).toBe(true);
    expect(textOf(r)).toMatch(/needs your approval/);
    expect(readFileSync(join(proj, 'src', 'a.ts'), 'utf8')).toBe(A);
  });

  it('is told when the notebook has no project folder', async () => {
    const e = claude(false);
    const c = await clientOf(e.handle, 'http://core.test/mcp/claude', threadToken(CLAUDE_SECRET, 'thr_1'));
    const r = await c.callTool({
      name: 'code_search_structure',
      arguments: { pattern: 'console.log($A)', language: 'ts' },
    });
    expect(textOf(r)).toMatch(/no project folder/);
  });
});
