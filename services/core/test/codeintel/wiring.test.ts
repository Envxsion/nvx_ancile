/**
 * CD1a: the wiring main.ts calls (`wiring/cd1a.ts`), end to end through the real pieces and nothing faked but the
 * language server itself: a program "Found on this computer" (a shim on a PATH folder that runs the fake server, so
 * the Windows .cmd launch is exercised too), turned on, then used through the tool registry. Held: the toolbox and
 * the code tools are registered (an override in config can switch one off); a found program is used without any
 * download; the errors after a write come back with it; a rename is judged file by file by permissions/decide, so a
 * protected file stops the whole rename; and the card sees the server as ready.
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CodeBriefing, CodeRenamePlan } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LspInstaller } from '../../src/codeintel/install';
import { offeredTools } from '../../src/conductor/tool-offer';
import type { AncileConfig } from '../../src/config/load';
import type { Env } from '../../src/env';
import type { ProjectFolders } from '../../src/notebooks/folder';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import type { ToolScope } from '../../src/tools/registry';
import { buildToolbox, type CodeIntelWiring, wireCodeIntel } from '../../src/wiring/cd1a';

const FAKE = fileURLToPath(new URL('./fake-lsp.mjs', import.meta.url));

let base: string;
let proj: string;
let wired: CodeIntelWiring | undefined;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1a-wire-')));
  proj = join(base, 'proj');
  mkdirSync(join(proj, 'src'), { recursive: true });
  writeFileSync(join(proj, 'src', 'a.ts'), 'export function greet(name) {\n  return name;\n}\n');
  writeFileSync(join(proj, 'src', 'b.ts'), 'import { greet } from "./a";\ngreet("b");\n');
});
afterEach(async () => {
  await wired?.stop();
  wired = undefined;
  await rm(base, { recursive: true, force: true });
});

/** A "typescript-language-server" on a PATH folder that is really the fake server. */
function shim(): string {
  const bin = join(base, 'bin');
  mkdirSync(bin, { recursive: true });
  if (process.platform === 'win32') {
    writeFileSync(join(bin, 'typescript-language-server.cmd'), `@"${process.execPath}" "${FAKE}" %*\r\n`);
  } else {
    const p = join(bin, 'typescript-language-server');
    writeFileSync(p, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
    chmodSync(p, 0o755);
  }
  return bin;
}

async function wire(
  config: Partial<AncileConfig['tools']> = {},
  guard?: (source: () => { label: string; idleSince: number; close: () => void }[]) => void,
) {
  const cfg = { tools: { workspace_root: '/workspace', ...config } } as unknown as AncileConfig;
  const env = { ANCILE_DATA_DIR: join(base, 'data'), ANCILE_WORKSPACE_DIR: join(base, 'data', 'ws') } as Env;
  const { workspace, tools } = await buildToolbox(env, cfg);
  const installer = new LspInstaller({
    dir: join(base, 'data', 'codeintel'),
    pathDirs: () => [shim()],
    pathExt: () => ['.cmd'],
    fetch: async () => {
      throw new Error('nothing may be downloaded here');
    },
  });
  const folders = {
    resolveProjectFolder: async () => ({ state: 'ready', path: proj, reach: 'full', allowed_inside: [] }),
  } as unknown as ProjectFolders;
  wired = await wireCodeIntel({
    tools,
    config: cfg,
    workspace,
    dataDir: join(base, 'data'),
    owner: { workspaceId: 'wsp_1' },
    folders: () => folders,
    decide: { policy: new BuiltinPolicy(), grants: { forPrincipal: async () => [] } },
    installer,
    ...(guard && { guard: { registerSessions: guard } }),
  });
  const scope: ToolScope = {
    workspaceId: 'wsp_1',
    notebookId: 'nbk_1',
    project: { dir: proj, roots: [proj] },
  };
  const run = (name: string, args: Record<string, unknown>) =>
    tools.get(name)?.execute(args, {
      idempotencyKey: 'k',
      signal: new AbortController().signal,
      scope,
    }) as Promise<unknown>;
  return { tools, wired, run, installer, workspace };
}

describe('what main.ts gets', () => {
  it('has the file tools, then the seven code tools, at the end of the list', async () => {
    const { tools } = await wire();
    const names = tools.list().map((t) => t.name);
    expect(names.slice(0, 4)).toEqual(['fs_read', 'fs_list', 'fs_write', 'fs_delete']);
    expect(names.slice(4, 11)).toEqual([
      'code_definition',
      'code_references',
      'code_symbols',
      'code_hover',
      'code_diagnostics',
      'code_open',
      'code_rename',
    ]);
  });

  it('offers a model the code tools only once a language server is turned on (their schemas cost every turn)', async () => {
    const { tools, installer } = await wire();
    const offered = () =>
      offeredTools(tools.list(), { hasRepos: true })
        .map((t) => t.name)
        .filter((n) => n.startsWith('code_'));
    expect(offered()).toEqual([]);
    // The lab and Claude Code are offered them either way: they have their own server list.
    expect(tools.list().filter((t) => t.offerToEngines)).toHaveLength(9);
    await installer.turnOn('typescript');
    expect(offered()).toHaveLength(7);
    await installer.turnOff('typescript');
    expect(offered()).toEqual([]);
  });

  it('lets config switch a tool off, the way it can for any tool', async () => {
    const { tools } = await wire({ tools: { code: { rename: { disabled: true } } } } as never);
    expect(tools.get('code_rename')).toBeUndefined();
    expect(tools.get('code_definition')).toBeDefined();
  });

  it('gives the card, the MCP tools and the lab hook what they need', async () => {
    const { wired: w } = await wire();
    expect(w.mcp.workspaceId).toBe('wsp_1');
    expect(await w.mcp.project('nbk_1')).toEqual({ dir: proj, roots: [proj] });
    expect(typeof w.routes.fetch).toBe('function');
    expect(typeof w.labErrors).toBe('function');
  });
});

describe('a server found on this computer, used end to end', () => {
  it('is off until turned on; then it answers, and nothing is downloaded', async () => {
    const { run, installer, wired: w } = await wire();
    const off = (await run('code_definition', {
      path: 'src/b.ts',
      line: 2,
      symbol: 'greet',
    })) as CodeBriefing;
    expect(off.source).toBe('text_search');
    expect(off.note).toMatch(/is off/);
    expect((await installer.describe('typescript')).foundOnPath).toBe(true);
    await installer.turnOn('typescript');
    expect(installer.sourceOf('typescript')).toBe('found');
    const on = (await run('code_definition', { path: 'src/b.ts', line: 2, symbol: 'greet' })) as CodeBriefing;
    expect(on.source).toBe('language_server');
    expect(on.items[0]?.at).toBe('src/a.ts:1');
    expect(w.manager.view('typescript')).toMatchObject({ state: 'ready', running: 1 });
  });

  it('lets the host guard close an idle server when memory is short, and the next call starts one again', async () => {
    const guard: { sessions?: () => { label: string; idleSince: number; close: () => void }[] } = {};
    const { run, installer } = await wire({}, (s) => {
      guard.sessions = s;
    });
    await installer.turnOn('typescript');
    expect(guard.sessions?.()).toEqual([]);
    await run('code_definition', { path: 'src/b.ts', line: 2, symbol: 'greet' });
    const idle = guard.sessions?.() ?? [];
    expect(idle).toHaveLength(1);
    expect(idle[0]?.label).toBe('TypeScript language server');
    expect(idle[0]?.idleSince).toBeGreaterThan(0);
    idle[0]?.close();
    await new Promise((r) => setTimeout(r, 400));
    expect(guard.sessions?.()).toEqual([]);
    const again = (await run('code_definition', {
      path: 'src/b.ts',
      line: 2,
      symbol: 'greet',
    })) as CodeBriefing;
    expect(again.source).toBe('language_server');
  });

  it('hands the errors of a written file back with the write', async () => {
    const { run, installer } = await wire();
    await installer.turnOn('typescript');
    const r = (await run('fs_write', {
      path: 'src/e.ts',
      content: 'const y: number = "s"; // ERROR: Type string is not assignable to number\n',
    })) as { errors_after_edit?: { errors: number; items: { message: string }[] } };
    expect(r.errors_after_edit?.errors).toBe(1);
    expect(r.errors_after_edit?.items[0]?.message).toMatch(/not assignable/);
  });

  it('renames across the project when every file is an ordinary one', async () => {
    const { run, installer } = await wire();
    await installer.turnOn('typescript');
    const done = (await run('code_rename', {
      path: 'src/a.ts',
      line: 1,
      symbol: 'greet',
      new_name: 'welcome',
    })) as CodeRenamePlan;
    expect(done.applied).toBe(true);
    expect(readFileSync(join(proj, 'src', 'b.ts'), 'utf8')).toContain('welcome("b")');
  });

  it('is stopped by a protected file: the gate judges each real file, and nothing is written', async () => {
    const { run, installer } = await wire();
    await installer.turnOn('typescript');
    mkdirSync(join(proj, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(proj, '.github', 'workflows', 'helper.js'), 'greet("ci");\n');
    const before = [
      readFileSync(join(proj, 'src', 'a.ts'), 'utf8'),
      readFileSync(join(proj, 'src', 'b.ts'), 'utf8'),
    ];
    const err = await run('code_rename', {
      path: 'src/a.ts',
      line: 1,
      symbol: 'greet',
      new_name: 'welcome',
    }).catch((e: unknown) => e);
    expect((err as { code?: string }).code).toBe('code.rename_refused');
    expect((err as { detail?: string }).detail).toMatch(/helper\.js.*protected/);
    expect([
      readFileSync(join(proj, 'src', 'a.ts'), 'utf8'),
      readFileSync(join(proj, 'src', 'b.ts'), 'utf8'),
    ]).toEqual(before);
    expect(readFileSync(join(proj, '.github', 'workflows', 'helper.js'), 'utf8')).toBe('greet("ci");\n');
  });
});
