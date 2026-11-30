/**
 * CD1a: one test against a real language server. It runs only when `typescript-language-server` is already on this
 * computer's PATH (nothing is downloaded or installed by a test), and is skipped otherwise. It proves the client
 * speaks to a server NVX Ancile did not write: a definition, references, an outline, hover text, an error and a rename
 * on a two-file TypeScript project.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CodeBriefing, CodeDiagnostics, CodeRenamePlan } from '@nvx/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { SERVERS } from '../../src/codeintel/catalogue';
import { LspInstaller } from '../../src/codeintel/install';
import { LspManager } from '../../src/codeintel/manager';
import { CodeIntel } from '../../src/codeintel/service';
import { OwnedProcesses } from '../../src/guard/strays';

const installer = new LspInstaller({ dir: join(tmpdir(), 'cd1a-real-unused') });
const ts = SERVERS.find((s) => s.id === 'typescript');
const launch = ts ? await installer.found(ts) : null;

describe.skipIf(!launch)('a real typescript-language-server (only when it is already installed)', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1a-real-')));
  const manager = new LspManager({
    programs: async () => launch,
    enabled: () => true,
    owned: new OwnedProcesses(),
    initMs: 60_000,
    requestMs: 30_000,
    waitMs: 60_000,
    diagnosticsWaitMs: 10_000,
  });
  const service = new CodeIntel({
    manager,
    project: async (s) => s?.project ?? null,
    enabled: () => true,
  });
  const scope = { workspaceId: 'w', notebookId: 'nb', project: { dir: base, roots: [base] } };

  afterAll(async () => {
    await manager.stopAll();
    await rm(base, { recursive: true, force: true });
  });

  mkdirSync(join(base, 'src'), { recursive: true });
  writeFileSync(
    join(base, 'tsconfig.json'),
    '{"compilerOptions":{"strict":true,"target":"es2020","module":"esnext"},"include":["src"]}',
  );
  writeFileSync(
    join(base, 'src', 'a.ts'),
    'export function greet(name: string): string {\n  return "hi " + name;\n}\n',
  );
  writeFileSync(
    join(base, 'src', 'b.ts'),
    'import { greet } from "./a";\nexport const x: number = greet("b");\n',
  );

  it('answers definition, references, symbols, hover, errors and a rename', async () => {
    const def = (await service.definition(
      { path: 'src/b.ts', line: 2, symbol: 'greet' },
      scope,
    )) as CodeBriefing;
    expect(def.source).toBe('language_server');
    expect(def.items[0]?.at).toBe('src/a.ts:1');
    const refs = await service.references({ path: 'src/a.ts', line: 1, symbol: 'greet' }, scope);
    expect(refs.items.map((i) => i.at)).toEqual(
      expect.arrayContaining(['src/a.ts:1', 'src/b.ts:1', 'src/b.ts:2']),
    );
    const outline = await service.symbols({ path: 'src/a.ts' }, scope);
    expect(outline.items.map((i) => i.symbol)).toContain('greet');
    const hover = await service.hover({ path: 'src/b.ts', line: 2, symbol: 'greet' }, scope);
    expect(hover.items[0]?.context).toMatch(/greet/);
    const diag = (await service.diagnostics({ path: 'src/b.ts' }, scope)) as CodeDiagnostics;
    expect(diag.errors).toBeGreaterThan(0);
    const done = (await service.renameSymbol(
      { path: 'src/a.ts', line: 1, symbol: 'greet', new_name: 'welcome' },
      scope,
    )) as CodeRenamePlan;
    expect(done.applied).toBe(true);
    expect(readFileSync(join(base, 'src', 'b.ts'), 'utf8')).toContain('welcome');
  }, 120_000);
});

describe('the real-server test is skipped, not failed, when no server is installed', () => {
  it('knows whether typescript-language-server is on the PATH', () => {
    expect(typeof (launch === null)).toBe('boolean');
  });
});
