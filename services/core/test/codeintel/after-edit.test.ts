/**
 * CD1a item 4 (LB7): after the built-in agent writes a file, that file's new errors come back with the tool's own
 * result, with the next step. Through the real tool registry and the real `fs_write`, against a real child process
 * (the fake language server). Held: the errors are listed, bounded and not repeated; a clean write, a file no
 * server covers, a server that is off or slow, and a failing check all leave the write's result exactly as it was.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AfterEdit, type ErrorsAfterEdit } from '../../src/codeintel/after-edit';
import { LspManager, type ManagerDeps } from '../../src/codeintel/manager';
import { CodeIntel } from '../../src/codeintel/service';
import { OwnedProcesses } from '../../src/guard/strays';
import { fsTools, Workspace } from '../../src/tools/builtin/fs';
import { ToolRegistry, type ToolScope } from '../../src/tools/registry';

const FAKE = fileURLToPath(new URL('./fake-lsp.mjs', import.meta.url));

let base: string;
let proj: string;
let managers: LspManager[] = [];

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1a-after-')));
  proj = join(base, 'proj');
  mkdirSync(join(proj, 'src'), { recursive: true });
});
afterEach(async () => {
  for (const m of managers) await m.stopAll();
  managers = [];
  await rm(base, { recursive: true, force: true });
});

function setup(
  o: { env?: Record<string, string>; manager?: Partial<ManagerDeps>; maxMs?: number; broken?: boolean } = {},
) {
  const manager = new LspManager({
    programs: async () => ({ command: process.execPath, args: [FAKE], env: o.env ?? {} }),
    enabled: () => true,
    owned: new OwnedProcesses(),
    requestMs: 600,
    initMs: 5000,
    diagnosticsWaitMs: 1500,
    ...o.manager,
  });
  managers.push(manager);
  const service = new CodeIntel({
    manager,
    project: async (scope) => scope?.project ?? null,
    enabled: () => true,
  });
  const after = new AfterEdit({
    service: o.broken
      ? {
          diagnostics: async () => {
            throw new Error('the check broke');
          },
        }
      : service,
    ...(o.maxMs !== undefined && { maxMs: o.maxMs }),
  });
  const ws = new Workspace(join(base, 'data', 'workspace'));
  mkdirSync(ws.dir, { recursive: true });
  const registry = new ToolRegistry();
  registry.addAfter(after.hook());
  for (const t of fsTools(ws)) registry.register(t);
  const scope: ToolScope = { workspaceId: 'w', notebookId: 'nb', project: { dir: proj, roots: [proj] } };
  const write = (path: string, content: string, s: ToolScope = scope) =>
    registry
      .get('fs_write')
      ?.execute(
        { path, content },
        { idempotencyKey: 'k', signal: new AbortController().signal, scope: s },
      ) as Promise<{ path: string; bytes: number; errors_after_edit?: ErrorsAfterEdit }>;
  return { write, registry };
}

const BAD = 'const a = 1;\nconst b: number = "s"; // ERROR: Type string is not assignable to number\n';

describe('the errors of a file just written come back with the write', () => {
  it('lists the new errors, with the next step', async () => {
    const { write } = setup();
    const r = await write('src/a.ts', BAD);
    expect(readFileSync(join(proj, 'src', 'a.ts'), 'utf8')).toBe(BAD);
    expect(r.bytes).toBe(Buffer.byteLength(BAD));
    expect(r.errors_after_edit).toMatchObject({
      file: 'src/a.ts',
      errors: 1,
      more: 0,
      items: [{ at: 'src/a.ts:2:1', message: 'Type string is not assignable to number', code: 'E1' }],
    });
    expect(r.errors_after_edit?.next).toMatch(/Fix them before you go on/);
  });

  it('adds nothing for a clean file', async () => {
    const { write } = setup();
    const r = await write('src/ok.ts', 'export const ok = 1;\n');
    expect(r).toEqual({ path: expect.stringMatching(/src\/ok\.ts$/), bytes: 21 });
    expect('errors_after_edit' in r).toBe(false);
  });

  it('does not repeat what it has already told the agent, and tells it again if it comes back', async () => {
    const { write } = setup();
    expect((await write('src/a.ts', BAD)).errors_after_edit?.errors).toBe(1);
    // The same error still there after another edit elsewhere in the file: not new.
    expect((await write('src/a.ts', `${BAD}const c = 2;\n`)).errors_after_edit).toBeUndefined();
    // Fixed: nothing to say.
    expect((await write('src/a.ts', 'const a = 1;\n')).errors_after_edit).toBeUndefined();
    // Broken again: new again.
    expect((await write('src/a.ts', BAD)).errors_after_edit?.errors).toBe(1);
  });

  it('is bounded: eight errors are listed, with the count of the rest', async () => {
    const { write } = setup();
    const many = Array.from({ length: 30 }, (_, i) => `const v${i}: number = "s"; // ERROR: wrong ${i}`).join(
      '\n',
    );
    const r = await write('src/many.ts', `${many}\n`);
    expect(r.errors_after_edit?.errors).toBe(30);
    expect(r.errors_after_edit?.items).toHaveLength(8);
    expect(r.errors_after_edit?.more).toBe(22);
  });
});

describe('it never gets in the way of the write', () => {
  it('says nothing for a file no server covers, or one outside a project folder', async () => {
    const { write } = setup();
    expect((await write('notes.md', '# hi\n')).errors_after_edit).toBeUndefined();
    const noProject = await write('plain.ts', BAD, { workspaceId: 'w', notebookId: 'nb' });
    expect(noProject.errors_after_edit).toBeUndefined();
  });

  it('says nothing when the server is turned off', async () => {
    const { write } = setup({ manager: { enabled: () => false } });
    const r = await write('src/a.ts', BAD);
    expect(r.errors_after_edit).toBeUndefined();
    expect(readFileSync(join(proj, 'src', 'a.ts'), 'utf8')).toBe(BAD);
  });

  it('does not wait for a server that never reports: the write is not delayed past the bound', async () => {
    const { write } = setup({ env: { FAKE_LSP_NO_PUSH: '1' }, maxMs: 300 });
    const t0 = Date.now();
    const r = await write('src/a.ts', BAD);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(r.errors_after_edit).toBeUndefined();
    expect(readFileSync(join(proj, 'src', 'a.ts'), 'utf8')).toBe(BAD);
  });

  it('a check that fails leaves the write’s result as it was', async () => {
    const { write } = setup({ broken: true });
    const r = await write('src/a.ts', BAD);
    expect(r.errors_after_edit).toBeUndefined();
    expect(r.bytes).toBe(Buffer.byteLength(BAD));
  });

  it('only fs_write is looked at: a read or a listing is returned as it was', async () => {
    const { registry } = setup();
    writeFileSync(join(proj, 'src', 'r.ts'), BAD);
    const scope: ToolScope = { workspaceId: 'w', notebookId: 'nb', project: { dir: proj, roots: [proj] } };
    const r = (await registry
      .get('fs_read')
      ?.execute(
        { path: 'src/r.ts' },
        { idempotencyKey: 'k', signal: new AbortController().signal, scope },
      )) as object;
    expect('errors_after_edit' in r).toBe(false);
  });
});
