/**
 * CD1a item 3 and 5: the code tools through the real entry point: the tool registry, `permissions/decide` on the
 * tool's own action and resource, and then `execute`, against a real child process (the fake language server over
 * stdio). Held: each answer is a briefing (symbol, signature, a few numbered lines, file:line, a handle) and is
 * capped; while a server is not ready, or crashes, or is too slow, the answer comes from a text search and says so;
 * a path outside the project folder is refused before any server hears of it; a rename is gated like a file write,
 * shows every file it changes, is refused if a file changed since, and writes nothing unless every check passed.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AncileError,
  BUILTIN_TOOL_PRESETS,
  type CodeBriefing,
  type CodeDiagnostics,
  type CodeOpened,
  type CodeRenamePlan,
} from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LspManager, type ManagerDeps } from '../../src/codeintel/manager';
import { applyEdits } from '../../src/codeintel/rename';
import { CodeIntel, type CodeIntelDeps } from '../../src/codeintel/service';
import { codeTools } from '../../src/codeintel/tools';
import { OwnedProcesses } from '../../src/guard/strays';
import { decide } from '../../src/permissions/decide';
import { Workspace } from '../../src/tools/builtin/fs';
import { ToolRegistry, type ToolScope } from '../../src/tools/registry';
import { depsWith, req } from '../permissions/golden';

const FAKE = fileURLToPath(new URL('./fake-lsp.mjs', import.meta.url));

let base: string;
let proj: string;
let ws: Workspace;
let managers: LspManager[] = [];
let log: string;
let canLink = true;

const write = (rel: string, text: string) => {
  const p = join(proj, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, text);
  return p;
};
const read = (rel: string) => readFileSync(join(proj, rel), 'utf8');

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1a-tools-')));
  proj = join(base, 'proj');
  mkdirSync(proj, { recursive: true });
  ws = new Workspace(join(base, 'data', 'workspace'));
  mkdirSync(ws.dir, { recursive: true });
  log = join(base, 'lsp.log');
  write('src/a.ts', 'export function greet(name) {\n  return name;\n}\nexport const hello = greet("a");\n');
  write(
    'src/b.ts',
    'import { greet } from "./a";\ngreet("b");\nfunction other() {\n  return greet("c");\n}\n',
  );
  write(
    'src/e.ts',
    'const x = 1;\nconst y: number = "s"; // ERROR: Type string is not assignable to number\n',
  );
});
afterEach(async () => {
  for (const m of managers) await m.stopAll();
  managers = [];
  await rm(base, { recursive: true, force: true });
});

interface Setup {
  env?: Record<string, string>;
  manager?: Partial<ManagerDeps>;
  deps?: Partial<CodeIntelDeps>;
  project?: boolean;
}

function setup(o: Setup = {}) {
  const owned = new OwnedProcesses();
  const manager = new LspManager({
    programs: async () => ({ command: process.execPath, args: [FAKE], env: { FAKE_LSP_LOG: log, ...o.env } }),
    enabled: () => true,
    owned,
    requestMs: 700,
    initMs: 5000,
    waitMs: 3000,
    diagnosticsWaitMs: 1500,
    ...o.manager,
  });
  managers.push(manager);
  const service = new CodeIntel({
    manager,
    project: async (scope) => scope?.project ?? null,
    enabled: () => true,
    ...o.deps,
  });
  const registry = new ToolRegistry();
  for (const t of codeTools({ service, ws })) registry.register(t);
  const scope: ToolScope =
    o.project === false
      ? { workspaceId: 'wsp_1', notebookId: 'nbk_1' }
      : { workspaceId: 'wsp_1', notebookId: 'nbk_1', project: { dir: proj, roots: [proj] } };
  const dd = { ...depsWith([]), fs: ws.probe(), workspaceRoot: ws.root };
  /** Through the gate (permissions/decide on the tool's own action and resource), then the tool. */
  const call = async (name: string, args: Record<string, unknown>) => {
    const spec = registry.get(name);
    if (!spec) throw new Error(`no tool ${name}`);
    const d = await decide(
      req(spec.action, spec.resource(args, scope), spec.tier, { destructive: spec.destructive, args }),
      dd,
    );
    if (d.outcome === 'deny') throw new Error(`denied: ${d.reason}`);
    if (d.outcome === 'ask') return { asked: true as const, tier: d.tier };
    return {
      asked: false as const,
      value: await spec.execute(args, { idempotencyKey: 'k', signal: new AbortController().signal, scope }),
    };
  };
  /** The same, but the person has said yes. */
  const approved = async (name: string, args: Record<string, unknown>) => {
    const spec = registry.get(name) as NonNullable<ReturnType<typeof registry.get>>;
    return spec.execute(args, { idempotencyKey: 'k', signal: new AbortController().signal, scope });
  };
  return { manager, service, registry, call, approved, scope, owned };
}

const briefing = async (s: ReturnType<typeof setup>, name: string, args: Record<string, unknown>) => {
  const r = await s.call(name, args);
  if (r.asked) throw new Error('asked');
  return r.value as CodeBriefing;
};

describe('the tools are registered, read tools are routine and rename asks', () => {
  it('lists the seven tools with their actions, and offers them to the lab and Claude Code', () => {
    const s = setup();
    const names = s.registry.list().map((t) => t.name);
    expect(names).toEqual([
      'code_definition',
      'code_references',
      'code_symbols',
      'code_hover',
      'code_diagnostics',
      'code_open',
      'code_rename',
    ]);
    expect(s.registry.list().every((t) => t.offerToEngines)).toBe(true);
    const tiers = Object.fromEntries(s.registry.list().map((t) => [t.name, t.tier]));
    expect(tiers.code_rename).toBe('gated');
    expect(tiers.code_definition).toBe('auto');
  });

  it('names the real file in the resource the gate decides on, the way the file tools do', () => {
    const s = setup();
    const res = s.registry.get('code_definition')?.resource({ path: 'src/a.ts' }, s.scope) as string;
    expect(res.startsWith('fs:/')).toBe(true);
    expect(res.endsWith('/proj/src/a.ts')).toBe(true);
  });
});

describe('the built-in tool presets let the code tools through', () => {
  it('reads in Research, Coding and Read only; rename in Coding alone; `code.run` stays where it was', () => {
    const allow = (id: string) => BUILTIN_TOOL_PRESETS.find((p) => p.id === id)?.tools_allow ?? [];
    const reads = [
      'code.definition',
      'code.references',
      'code.symbols',
      'code.hover',
      'code.diagnostics',
      'code.open',
    ];
    for (const id of ['research', 'coding', 'read_only'])
      for (const a of reads) expect(allow(id), `${id} ${a}`).toContain(a);
    expect(allow('coding')).toContain('code.rename');
    expect(allow('research')).not.toContain('code.rename');
    expect(allow('read_only')).not.toContain('code.rename');
    expect(allow('read_only')).not.toContain('code.run');
  });
});

describe('a definition is a briefing', () => {
  it('names the symbol, its signature, a few numbered lines, file:line and a handle', async () => {
    const s = setup();
    const b = await briefing(s, 'code_definition', { path: 'src/b.ts', line: 2, symbol: 'greet' });
    expect(b.source).toBe('language_server');
    expect(b.server).toBe('typescript');
    expect(b.note).toBeNull();
    expect(b.items).toHaveLength(1);
    const i = b.items[0] as CodeBriefing['items'][number];
    expect(i.symbol).toBe('greet');
    expect(i.kind).toBe('function');
    expect(i.signature).toBe('export function greet(name) {');
    expect(i.at).toBe('src/a.ts:1');
    expect(i.context).toContain('1 | export function greet(name) {');
    expect(i.context.split('\n').length).toBeLessThanOrEqual(5);
    expect(i.handle).toMatch(/^src\/a\.ts#L1-L\d+$/);
  });

  it('opens more through the handle, inside the project folder only', async () => {
    const s = setup();
    const b = await briefing(s, 'code_definition', { path: 'src/b.ts', line: 2, symbol: 'greet' });
    const handle = (b.items[0] as { handle: string }).handle;
    const o = await s.call('code_open', { handle });
    if (o.asked) throw new Error('asked');
    const opened = o.value as CodeOpened;
    expect(opened.text).toContain('export function greet(name) {');
    expect(opened.from).toBe(1);
    expect(opened.at).toBe('src/a.ts:1');
    // A handle cannot name a file outside the folder.
    await expect(s.call('code_open', { handle: '../../etc/passwd#L1-L5' })).rejects.toMatchObject({
      code: 'code.outside_project',
    });
    await expect(s.call('code_open', { handle: 'nonsense' })).rejects.toMatchObject({
      code: 'code.bad_handle',
    });
  });

  it('takes a column when there is no single name, and refuses a place that is not in the file', async () => {
    const s = setup();
    const b = await briefing(s, 'code_definition', { path: 'src/b.ts', line: 2, column: 2 });
    expect((b.items[0] as { at: string }).at).toBe('src/a.ts:1');
    await expect(
      s.call('code_definition', { path: 'src/b.ts', line: 99, symbol: 'greet' }),
    ).rejects.toMatchObject({
      code: 'code.bad_position',
    });
    await expect(
      s.call('code_definition', { path: 'src/b.ts', line: 2, symbol: 'nope' }),
    ).rejects.toMatchObject({
      code: 'code.bad_position',
    });
  });
});

describe('references, symbols, hover and diagnostics', () => {
  it('lists every use, each with its line, and caps the list with a count of the rest', async () => {
    const s = setup();
    const all = await briefing(s, 'code_references', { path: 'src/a.ts', line: 1, symbol: 'greet' });
    expect(all.items.map((i) => i.at).sort()).toEqual(
      ['src/a.ts:1', 'src/a.ts:4', 'src/b.ts:1', 'src/b.ts:2', 'src/b.ts:4'].sort(),
    );
    const two = await briefing(s, 'code_references', {
      path: 'src/a.ts',
      line: 1,
      symbol: 'greet',
      limit: 2,
    });
    expect(two.items).toHaveLength(2);
    expect(two.more).toBe(3);
    expect(two.truncated).toBe(true);
  });

  it('caps the size of an answer however many results there are', async () => {
    const s = setup();
    const long = `${'x'.repeat(150)}\n`;
    const lines = Array.from({ length: 40 }, (_, i) => `target(${i}); // ${long.trim()}`).join('\n');
    write('src/many.ts', `export function target(n) {\n  return n;\n}\n${lines}\n`);
    const b = await briefing(s, 'code_references', {
      path: 'src/many.ts',
      line: 1,
      symbol: 'target',
      limit: 20,
    });
    expect(JSON.stringify(b).length).toBeLessThan(8000);
    expect(b.items.length).toBeLessThan(21);
    expect(b.more).toBeGreaterThan(0);
    expect(b.truncated).toBe(true);
  });

  it('outlines a file: each symbol with kind, signature, line and a handle that spans it', async () => {
    const s = setup();
    const b = await briefing(s, 'code_symbols', { path: 'src/b.ts' });
    expect(b.items.map((i) => [i.symbol, i.kind])).toEqual([['other', 'function']]);
    expect(b.items[0]?.handle).toBe('src/b.ts#L3-L5');
    expect(b.items[0]?.signature).toBe('function other() {');
  });

  it('finds symbols by name across the project', async () => {
    const s = setup();
    const b = await briefing(s, 'code_symbols', { query: 'gre' });
    expect(b.source).toBe('language_server');
    expect(b.items.map((i) => i.symbol)).toContain('greet');
  });

  it('says what a symbol is, from the hover text', async () => {
    const s = setup();
    const b = await briefing(s, 'code_hover', { path: 'src/b.ts', line: 2, symbol: 'greet' });
    expect(b.items[0]?.signature).toBe('export function greet(name) {');
    expect(b.items[0]?.context).toContain('export function greet(name) {');
  });

  it('lists the errors of a file with their line, and counts them', async () => {
    const s = setup();
    const r = await s.call('code_diagnostics', { path: 'src/e.ts' });
    if (r.asked) throw new Error('asked');
    const d = r.value as CodeDiagnostics;
    expect(d.source).toBe('language_server');
    expect(d.errors).toBe(1);
    expect(d.items[0]).toMatchObject({
      at: 'src/e.ts:2:1',
      severity: 'error',
      message: 'Type string is not assignable to number',
      code: 'E1',
    });
    expect(d.items[0]?.line).toContain('const y: number');
  });
});

describe('until a server is ready, the answer comes from a text search and says so', () => {
  it('a server that is still starting', async () => {
    const s = setup({ env: { FAKE_LSP_INIT_DELAY: '800' }, manager: { waitMs: 50 } });
    const b = await briefing(s, 'code_definition', { path: 'src/b.ts', line: 2, symbol: 'greet' });
    expect(b.source).toBe('text_search');
    expect(b.note).toMatch(/still starting/);
    expect(b.note).toMatch(/text search/);
    expect(b.items.map((i) => i.at)).toContain('src/a.ts:1');
    expect(b.items[0]?.signature).toBe('export function greet(name) {');
  });

  it('a server that is turned off', async () => {
    const s = setup({ manager: { enabled: () => false } });
    const b = await briefing(s, 'code_references', { path: 'src/a.ts', line: 1, symbol: 'greet' });
    expect(b.source).toBe('text_search');
    expect(b.note).toMatch(/is off/);
    expect(b.items.length).toBeGreaterThanOrEqual(5);
  });

  it('a server that crashes mid-call', async () => {
    const s = setup({ env: { FAKE_LSP_CRASH: 'textDocument/references' } });
    const b = await briefing(s, 'code_references', { path: 'src/a.ts', line: 1, symbol: 'greet' });
    expect(b.source).toBe('text_search');
    expect(b.note).toMatch(/language server stopped/);
    expect(b.items.length).toBeGreaterThanOrEqual(5);
  });

  it('a server that does not answer in time', async () => {
    const s = setup({ env: { FAKE_LSP_HANG: 'textDocument/hover' } });
    const b = await briefing(s, 'code_hover', { path: 'src/b.ts', line: 2, symbol: 'greet' });
    expect(b.source).toBe('text_search');
    expect(b.note).toMatch(/did not answer/);
  });

  it('errors cannot be listed without a server, and the answer says so', async () => {
    const s = setup({ manager: { enabled: () => false } });
    const r = await s.call('code_diagnostics', { path: 'src/e.ts' });
    if (r.asked) throw new Error('asked');
    const d = r.value as CodeDiagnostics;
    expect(d.source).toBe('text_search');
    expect(d.items).toEqual([]);
    expect(d.note).toMatch(/cannot be listed/);
  });
});

describe('scope: only files inside the notebook’s project folder', () => {
  it('refuses a path outside the folder before any server hears of it', async () => {
    const s = setup();
    mkdirSync(join(base, 'elsewhere'), { recursive: true });
    writeFileSync(join(base, 'elsewhere', 'x.ts'), 'export const x = 1;\n');
    for (const path of ['../elsewhere/x.ts', join(base, 'elsewhere', 'x.ts'), 'src/../../elsewhere/x.ts']) {
      const err = await s.call('code_definition', { path, line: 1, symbol: 'x' }).catch((e: unknown) => e);
      expect(err, path).toBeInstanceOf(AncileError);
      expect((err as AncileError).code, path).toBe('code.outside_project');
    }
    expect(existsSync(log)).toBe(false);
  });

  it('refuses a link inside the folder that leads out of it', async () => {
    const s = setup();
    mkdirSync(join(base, 'elsewhere'), { recursive: true });
    writeFileSync(join(base, 'elsewhere', 'y.ts'), 'export const y = 1;\n');
    try {
      symlinkSync(join(base, 'elsewhere'), join(proj, 'out'), 'junction');
    } catch {
      canLink = false;
    }
    if (!canLink) return;
    await expect(s.call('code_definition', { path: 'out/y.ts', line: 1, symbol: 'y' })).rejects.toMatchObject(
      {
        code: 'code.outside_project',
      },
    );
    expect(existsSync(log)).toBe(false);
  });

  it('refuses when the notebook has no project folder', async () => {
    const s = setup({ project: false });
    await expect(
      s.call('code_definition', { path: 'src/a.ts', line: 1, symbol: 'greet' }),
    ).rejects.toMatchObject({
      code: 'code.no_project',
    });
  });

  it('refuses a kind of file no server covers', async () => {
    const s = setup();
    write('notes.md', '# hi\n');
    await expect(s.call('code_definition', { path: 'notes.md', line: 1, column: 1 })).rejects.toMatchObject({
      code: 'code.unsupported_file',
    });
  });

  it('keeps a limited folder to its allowed part', async () => {
    const s = setup();
    const scope = { ...s.scope, project: { dir: proj, roots: [join(proj, 'src')] } };
    write('private/p.ts', 'export const p = 1;\n');
    const spec = s.registry.get('code_definition') as NonNullable<ReturnType<typeof s.registry.get>>;
    const ctx = { idempotencyKey: 'k', signal: new AbortController().signal, scope };
    await expect(spec.execute({ path: 'private/p.ts', line: 1, symbol: 'p' }, ctx)).rejects.toMatchObject({
      code: 'code.outside_project',
    });
    expect(await spec.execute({ path: 'src/a.ts', line: 1, symbol: 'greet' }, ctx)).toBeTruthy();
  });
});

describe('a rename is a patch the gate sees', () => {
  const args = { path: 'src/a.ts', line: 1, symbol: 'greet', new_name: 'welcome' };

  it('asks like a file write, shows every file it changes, and then changes them all', async () => {
    const s = setup();
    const r = await s.call('code_rename', args);
    expect(r).toEqual({ asked: true, tier: 'gated' });
    const preview = (await s.registry.get('code_rename')?.preview?.(args, s.scope)) as CodeRenamePlan;
    expect(preview.applied).toBe(false);
    expect(preview.files.map((f) => f.at).sort()).toEqual(['src/a.ts', 'src/b.ts']);
    expect(preview.edits).toBe(5);
    expect(preview.sample).toContain('+ export function welcome(name) {');
    // Nothing is written by a preview.
    expect(read('src/a.ts')).toContain('function greet');
    const done = (await s.approved('code_rename', args)) as CodeRenamePlan;
    expect(done.applied).toBe(true);
    expect(read('src/a.ts')).toBe(
      'export function welcome(name) {\n  return name;\n}\nexport const hello = welcome("a");\n',
    );
    expect(read('src/b.ts')).toBe(
      'import { welcome } from "./a";\nwelcome("b");\nfunction other() {\n  return welcome("c");\n}\n',
    );
  });

  it('refuses when a file changed since the preview, and writes nothing', async () => {
    const s = setup();
    await s.registry.get('code_rename')?.preview?.(args, s.scope);
    const before = read('src/a.ts');
    write('src/b.ts', `${read('src/b.ts')}// someone else's edit\n`);
    const err = await s.approved('code_rename', args).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AncileError);
    expect((err as AncileError).code).toBe('code.file_changed');
    expect(read('src/a.ts')).toBe(before);
    expect(read('src/b.ts')).toContain("someone else's edit");
    expect(read('src/b.ts')).toContain('greet("b")');
  });

  it('refuses when a file changes between the server’s answer and the write', async () => {
    let touched = false;
    const s = setup({
      deps: {
        gateWrite: async () => {
          // The gate is asked for each file before any is written: this is the moment someone else saves.
          if (!touched) {
            touched = true;
            appendFileSync(join(proj, 'src', 'b.ts'), '// late edit\n');
          }
          return { ok: true };
        },
      },
    });
    const before = read('src/a.ts');
    await expect(s.approved('code_rename', args)).rejects.toMatchObject({ code: 'code.file_changed' });
    expect(read('src/a.ts')).toBe(before);
  });

  it('asks the gate for each real file, and one it refuses stops the whole rename', async () => {
    const asked: string[] = [];
    const s = setup({
      deps: {
        gateWrite: async (file) => {
          asked.push(file.replaceAll('\\', '/'));
          return file.endsWith('b.ts') ? { ok: false, reason: 'that file is protected' } : { ok: true };
        },
      },
    });
    const before = [read('src/a.ts'), read('src/b.ts')];
    const err = await s.approved('code_rename', args).catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.rename_refused');
    expect(asked.map((f) => f.split('/').pop()).sort()).toEqual(['a.ts', 'b.ts']);
    expect([read('src/a.ts'), read('src/b.ts')]).toEqual(before);
  });

  it('is refused, not guessed, while no server is ready: a text search is never used for a rename', async () => {
    const s = setup({ manager: { enabled: () => false } });
    const err = await s.approved('code_rename', args).catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.server_not_ready');
    expect(read('src/a.ts')).toContain('function greet');
  });

  it('refuses a name the language cannot use, and a rename to the same name', async () => {
    const s = setup();
    await expect(s.approved('code_rename', { ...args, new_name: 'not a name' })).rejects.toMatchObject({
      code: 'code.rename_refused',
    });
    await expect(s.approved('code_rename', { ...args, new_name: 'greet' })).rejects.toMatchObject({
      code: 'code.rename_refused',
    });
  });

  it('refuses edits that do not line up with the file (a stale server), and edits that overlap', () => {
    const text = 'let a = 1;\r\nlet bb = a;\r\n';
    const at = (line: number, from: number, to: number, newText = 'z') => ({
      range: { start: { line, character: from }, end: { line, character: to } },
      newText,
    });
    expect(applyEdits(text, [at(0, 4, 5), at(1, 9, 10)], 'a', 'f.ts')).toBe('let z = 1;\r\nlet bb = z;\r\n');
    // The range holds other text than the name: the file is not the one the server worked from.
    const why = (edits: ReturnType<typeof at>[]) => {
      try {
        applyEdits(text, edits, 'a', 'f.ts');
      } catch (e) {
        return (e as AncileError).detail;
      }
      return 'no error';
    };
    expect(why([at(0, 5, 6)])).toMatch(/does not line up/);
    expect(why([at(7, 0, 1)])).toMatch(/not in f\.ts/);
    expect(why([at(0, 4, 5), at(0, 4, 5)])).toMatch(/overlap/);
  });
});

describe('several languages in one repository, and Windows paths', () => {
  it('runs one server per language, each rooted at its own project marker', async () => {
    const s = setup();
    write('api/pyproject.toml', '');
    write('api/app.py', 'def helper():\n    return 1\n\nhelper()\n');
    const ts = await briefing(s, 'code_definition', { path: 'src/b.ts', line: 2, symbol: 'greet' });
    const py = await briefing(s, 'code_definition', { path: 'api/app.py', line: 4, symbol: 'helper' });
    expect(ts.server).toBe('typescript');
    expect(py.server).toBe('python');
    expect(py.items[0]?.at).toBe('api/app.py:1');
    // The servers are rooted at the real spelling of the project folder (a temp folder may be given by a short name).
    const realProj = realpathSync.native(proj);
    expect(
      s.owned
        .alive()
        .map((p) => p.owner)
        .sort(),
    ).toEqual([`lsp:python:${join(realProj, 'api')}`, `lsp:typescript:${realProj}`]);
  });

  it.runIf(process.platform === 'win32')(
    'takes the file in the drive letter’s other case and in the "/C:/" form the file tools show',
    async () => {
      const s = setup();
      const lower = join(proj, 'src', 'b.ts').replace(/^./, (c) => c.toLowerCase());
      const posix = `/${join(proj, 'src', 'b.ts').replaceAll('\\', '/')}`;
      for (const path of [lower, posix]) {
        const b = await briefing(s, 'code_definition', { path, line: 2, symbol: 'greet' });
        expect(b.source, path).toBe('language_server');
        expect(b.items[0]?.at, path).toBe('src/a.ts:1');
      }
    },
  );
});
