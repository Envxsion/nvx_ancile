/**
 * CD1b item 4 and the wiring main.ts calls (`wiring/cd1a.ts`), end to end through the real pieces and nothing faked
 * but ast-grep itself: a program "Found on this computer" (a launcher on a PATH folder that runs the fake, so the
 * Windows .cmd launch is exercised too), turned on through the installer, then used through the tool registry. Held:
 * the two tools are registered after the code tools; a model is offered them only once ast-grep is turned on (and
 * turning on a language server offers the code tools but not these); the lab and Claude Code are offered them either
 * way; a found program is used with no download; a rewrite is judged file by file by permissions/decide, so a
 * protected file stops the whole rewrite; a launcher that goes through the command shell is not handed a pattern it
 * could misread; and the card sees ast-grep as ready.
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CodeBriefing, CodeRewritePlan } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LspInstaller } from '../../src/codeintel/install';
import { CodeServers } from '../../src/codeintel/servers';
import { offeredTools } from '../../src/conductor/tool-offer';
import type { AncileConfig } from '../../src/config/load';
import type { Env } from '../../src/env';
import type { ProjectFolders } from '../../src/notebooks/folder';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import type { ToolScope } from '../../src/tools/registry';
import { buildToolbox, type CodeIntelWiring, wireCodeIntel } from '../../src/wiring/cd1a';

const FAKE = fileURLToPath(new URL('./fake-astgrep.mjs', import.meta.url));

let base: string;
let proj: string;
let wired: CodeIntelWiring | undefined;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1b-wire-')));
  proj = join(base, 'proj');
  mkdirSync(join(proj, 'src'), { recursive: true });
  writeFileSync(join(proj, 'src', 'a.ts'), 'export function run(x) {\n  console.log(x);\n}\n');
  writeFileSync(join(proj, 'src', 'b.ts'), 'console.log(count);\nfoo(1);\n');
});
afterEach(async () => {
  await wired?.stop();
  wired = undefined;
  await rm(base, { recursive: true, force: true });
});

/** An "ast-grep" on a PATH folder that is really the fake. */
function shim(): string {
  const bin = join(base, 'bin');
  mkdirSync(bin, { recursive: true });
  if (process.platform === 'win32') {
    writeFileSync(join(bin, 'ast-grep.cmd'), `@"${process.execPath}" "${FAKE}" %*\r\n`);
  } else {
    const p = join(bin, 'ast-grep');
    writeFileSync(p, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
    chmodSync(p, 0o755);
  }
  return bin;
}

async function wire(config: Partial<AncileConfig['tools']> = {}) {
  const cfg = { tools: { workspace_root: '/workspace', ...config } } as unknown as AncileConfig;
  const env = { ANCILE_DATA_DIR: join(base, 'data'), ANCILE_WORKSPACE_DIR: join(base, 'data', 'ws') } as Env;
  const { workspace, tools } = await buildToolbox(env, cfg);
  const installer = new LspInstaller({
    dir: join(base, 'data', 'codeintel'),
    pathDirs: () => [shim()],
    pathExt: () => ['.cmd'],
    // A `.cmd` launcher is not offered as ast-grep on Windows; this one stands in for the program here.
    allowScripts: true,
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
  });
  // A call by notebook only, as the lab and Claude Code make it: the project folder is found from the notebook.
  const scope: ToolScope = { workspaceId: 'wsp_1', notebookId: 'nbk_1' };
  const run = (name: string, args: Record<string, unknown>) =>
    tools.get(name)?.execute(args, {
      idempotencyKey: 'k',
      signal: new AbortController().signal,
      scope: { ...scope, project: { dir: proj, roots: [proj] } },
    }) as Promise<unknown>;
  return { tools, wired, run, installer };
}

describe('what main.ts gets', () => {
  it('has the file tools, the seven code tools, and then the two structure tools, at the end of the list', async () => {
    const { tools } = await wire();
    const names = tools.list().map((t) => t.name);
    expect(names.slice(4, 11)).toEqual([
      'code_definition',
      'code_references',
      'code_symbols',
      'code_hover',
      'code_diagnostics',
      'code_open',
      'code_rename',
    ]);
    expect(names.slice(11)).toEqual(['code_search_structure', 'code_rewrite']);
  });

  it('offers a model the structure tools only once ast-grep is turned on, and the code tools only for a language server', async () => {
    const { tools, installer } = await wire();
    const offered = () =>
      offeredTools(tools.list(), { hasRepos: true })
        .map((t) => t.name)
        .filter((n) => n.startsWith('code_'));
    expect(offered()).toEqual([]);
    // The lab and Claude Code are offered all nine either way: they have their own server list.
    expect(tools.list().filter((t) => t.offerToEngines)).toHaveLength(9);
    await installer.turnOn('ast-grep');
    // Only these two: ast-grep is not a language server, so the seven code tools stay out of the turn.
    expect(offered()).toEqual(['code_search_structure', 'code_rewrite']);
    await installer.turnOff('ast-grep');
    expect(offered()).toEqual([]);
  });

  it('lets config switch either tool off, the way it can for any tool', async () => {
    const { tools } = await wire({ tools: { code: { rewrite: { disabled: true } } } } as never);
    expect(tools.get('code_rewrite')).toBeUndefined();
    expect(tools.get('code_search_structure')).toBeDefined();
  });

  it('hands the MCP server the search, and the card sees ast-grep', async () => {
    const { wired: w } = await wire();
    expect(typeof w.structure.search).toBe('function');
    expect(w.mcp.registry.get('code_search_structure')).toBeDefined();
  });
});

describe('ast-grep found on this computer, used end to end', () => {
  it('is off until turned on; then it answers, and nothing is downloaded', async () => {
    const { run, installer, wired: w } = await wire();
    const off = await run('code_search_structure', { pattern: 'console.log($A)', language: 'ts' }).catch(
      (e: unknown) => e,
    );
    expect((off as { code?: string }).code).toBe('code.structure_off');
    expect((await installer.describe('ast-grep')).foundOnPath).toBe(true);
    await installer.turnOn('ast-grep');
    expect(installer.sourceOf('ast-grep')).toBe('found');
    const on = (await run('code_search_structure', {
      pattern: 'console.log($A)',
      language: 'ts',
    })) as CodeBriefing;
    expect(on.source).toBe('ast_grep');
    expect(on.items.map((i) => i.at)).toEqual(['src/a.ts:2', 'src/b.ts:1']);
    const card = new CodeServers(installer, w.manager);
    expect(await card.view('ast-grep')).toMatchObject({
      state: 'ready',
      source: 'found',
      kind: 'structure_search',
    });
  });

  it('rewrites across the project when every file is an ordinary one', async () => {
    const { run, installer } = await wire();
    await installer.turnOn('ast-grep');
    const done = (await run('code_rewrite', {
      pattern: 'console.log($A)',
      replacement: 'log($A)',
      language: 'ts',
    })) as CodeRewritePlan;
    expect(done.applied).toBe(true);
    expect(readFileSync(join(proj, 'src', 'a.ts'), 'utf8')).toContain('  log(x);');
    expect(readFileSync(join(proj, 'src', 'b.ts'), 'utf8')).toBe('log(count);\nfoo(1);\n');
  });

  it('is stopped by a protected file: the gate judges each real file, and nothing is written', async () => {
    const { run, installer } = await wire();
    await installer.turnOn('ast-grep');
    mkdirSync(join(proj, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(proj, '.github', 'workflows', 'helper.ts'), 'console.log("ci");\n');
    const before = [
      readFileSync(join(proj, 'src', 'a.ts'), 'utf8'),
      readFileSync(join(proj, 'src', 'b.ts'), 'utf8'),
    ];
    const err = await run('code_rewrite', {
      pattern: 'console.log($A)',
      replacement: 'log($A)',
      language: 'ts',
    }).catch((e: unknown) => e);
    expect((err as { code?: string }).code).toBe('code.rewrite_refused');
    expect((err as { detail?: string }).detail).toMatch(/helper\.ts.*protected/);
    expect([
      readFileSync(join(proj, 'src', 'a.ts'), 'utf8'),
      readFileSync(join(proj, 'src', 'b.ts'), 'utf8'),
    ]).toEqual(before);
    expect(readFileSync(join(proj, '.github', 'workflows', 'helper.ts'), 'utf8')).toBe(
      'console.log("ci");\n',
    );
  });

  it.skipIf(process.platform !== 'win32')(
    'does not hand a pattern a command script could misread to a launcher that needs the command shell',
    async () => {
      const { run, installer } = await wire();
      await installer.turnOn('ast-grep');
      const err = await run('code_search_structure', { pattern: 'a && b', language: 'ts' }).catch(
        (e: unknown) => e,
      );
      expect((err as { code?: string }).code).toBe('code.structure_failed');
      expect((err as { hint?: string }).hint).toMatch(/without quotes/);
      // A pattern with brackets and a dollar sign is fine: it is quoted.
      const ok = (await run('code_search_structure', { pattern: 'foo($A)', language: 'ts' })) as CodeBriefing;
      expect(ok.items.map((i) => i.at)).toEqual(['src/b.ts:2']);
    },
  );
});
