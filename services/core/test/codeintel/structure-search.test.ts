/**
 * CD1b item 2: `code_search_structure` through the real entry point: the tool registry, `permissions/decide` on the
 * tool's own action and resource, then `execute`, against a real child process (a fake ast-grep that speaks its JSON
 * output, `fake-astgrep.mjs`). Held: it is a routine read; an answer is a briefing (file:line, the matched node, a few
 * numbered lines, what each metavariable stood for, a handle) in a stable order and capped; it looks only inside the
 * project folder (a path outside it, a match the program reports outside it, and a limited folder's other parts are
 * all kept out); it is run from a folder of ours so a project's own sgconfig.yml is never read; a pattern never reaches
 * the program as an option; and a program that is off, fails, hangs or prints rubbish gives a typed error.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AncileError, BUILTIN_TOOL_PRESETS, type CodeBriefing } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseHandle, renderBriefing } from '../../src/codeintel/briefing';
import { StructureCode, type StructureDeps } from '../../src/codeintel/structure';
import { structureTools } from '../../src/codeintel/structure-tools';
import { decide } from '../../src/permissions/decide';
import { Workspace } from '../../src/tools/builtin/fs';
import { ToolRegistry, type ToolScope } from '../../src/tools/registry';
import { depsWith, req } from '../permissions/golden';

const FAKE = fileURLToPath(new URL('./fake-astgrep.mjs', import.meta.url));

let base: string;
let proj: string;
let ws: Workspace;
let log: string;

const write = (rel: string, text: string) => {
  const p = join(proj, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, text);
  return p;
};
const runs = (): { argv: string[]; cwd: string }[] =>
  existsSync(log)
    ? readFileSync(log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1b-search-')));
  proj = join(base, 'proj');
  mkdirSync(proj, { recursive: true });
  ws = new Workspace(join(base, 'data', 'workspace'));
  mkdirSync(ws.dir, { recursive: true });
  log = join(base, 'sg.log');
  write('src/a.ts', 'export function run(x) {\n  console.log(x);\n  return x;\n}\nconsole.log("done");\n');
  write('src/b.ts', 'import { run } from "./a";\nconsole.log(count);\nfoo(a, b);\n');
  write('lib/c.ts', 'foo(1);\n');
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

interface Setup {
  env?: Record<string, string>;
  deps?: Partial<StructureDeps>;
  project?: boolean;
  roots?: string[];
}

const owners: { tracked: number[]; ended: string[] } = { tracked: [], ended: [] };

function setup(o: Setup = {}) {
  owners.tracked = [];
  owners.ended = [];
  const structure = new StructureCode({
    program: async () => ({
      command: process.execPath,
      args: [FAKE],
      env: { FAKE_ASTGREP_LOG: log, ...o.env },
    }),
    project: async (scope) => scope?.project ?? null,
    workDir: join(base, 'data', 'astgrep'),
    owned: {
      track: (c) => {
        if (c.pid) owners.tracked.push(c.pid);
      },
      endOwner: (k) => {
        owners.ended.push(k);
      },
    },
    ...o.deps,
  });
  const registry = new ToolRegistry();
  for (const t of structureTools({ structure, ws })) registry.register(t);
  const scope: ToolScope =
    o.project === false
      ? { workspaceId: 'wsp_1', notebookId: 'nbk_1' }
      : {
          workspaceId: 'wsp_1',
          notebookId: 'nbk_1',
          project: { dir: proj, roots: o.roots ?? [proj] },
        };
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
  return { structure, registry, call, scope };
}

const search = async (s: ReturnType<typeof setup>, args: Record<string, unknown>) => {
  const r = await s.call('code_search_structure', args);
  if (r.asked) throw new Error('asked');
  return r.value as CodeBriefing;
};

describe('the tool is registered, and reading is routine', () => {
  it('is a read tool offered to the lab and Claude Code, whose resource is the real folder', () => {
    const s = setup();
    const t = s.registry.get('code_search_structure');
    expect(t).toMatchObject({
      action: 'code.search_structure',
      tier: 'auto',
      destructive: false,
      readOnly: true,
      offerToEngines: true,
    });
    expect(t?.resource({ path: 'src' }, s.scope).replaceAll('\\', '/')).toMatch(/^fs:\/.*\/proj\/src$/);
  });

  it('does not ask, and Research, Coding and Read only let it through (rewrite is Coding’s alone)', async () => {
    const s = setup();
    const r = await s.call('code_search_structure', { pattern: 'foo($A)', language: 'ts' });
    expect(r.asked).toBe(false);
    const allowed = (id: string) =>
      BUILTIN_TOOL_PRESETS.find((p) => p.id === id)?.tools_allow?.includes('code.search_structure');
    expect(allowed('research')).toBe(true);
    expect(allowed('coding')).toBe(true);
    expect(allowed('read_only')).toBe(true);
    const rewrite = (id: string) =>
      BUILTIN_TOOL_PRESETS.find((p) => p.id === id)?.tools_allow?.includes('code.rewrite');
    expect(rewrite('coding')).toBe(true);
    expect(rewrite('research')).toBe(false);
    expect(rewrite('read_only')).toBe(false);
  });
});

describe('an answer is a briefing', () => {
  it('names file:line, the matched node, numbered lines around it, the captures and a handle', async () => {
    const s = setup();
    const b = await search(s, { pattern: 'console.log($A)', language: 'ts' });
    expect(b.source).toBe('ast_grep');
    expect(b.server).toBe('ast-grep');
    expect(b.note).toBeNull();
    // The program lists files in an order of its own; the briefing is always by file and line.
    expect(b.items.map((i) => i.at)).toEqual(['src/a.ts:2', 'src/a.ts:5', 'src/b.ts:2']);
    const first = b.items[0];
    expect(first).toMatchObject({
      kind: 'match',
      node: 'console.log(x)',
      symbol: 'console.log(x)',
      signature: 'console.log(x);',
      handle: 'src/a.ts#L2-L2',
    });
    expect(first?.captures).toEqual([{ name: 'A', text: 'x', multi: false }]);
    expect(first?.context).toContain('2 |   console.log(x);');
    expect(first?.context).toContain('1 | export function run(x) {');
    expect(parseHandle(first?.handle ?? '')).toEqual({ rel: 'src/a.ts', from: 2, to: 2 });
    expect(b.items[1]?.captures).toEqual([{ name: 'A', text: '"done"', multi: false }]);
  });

  it('says what several nodes stood for, and reads the line numbers of a file with accents right', async () => {
    write('src/d.ts', '// café é\nfoo(a, b);\n');
    const s = setup();
    const b = await search(s, { pattern: 'foo($$$ARGS)', language: 'ts', path: 'src' });
    const d = b.items.find((i) => i.at.startsWith('src/d.ts'));
    expect(d?.at).toBe('src/d.ts:2');
    expect(d?.captures).toEqual([{ name: 'ARGS', text: 'a, b', multi: true }]);
  });

  it('renders as text an app or a model can read, with each capture and the way to open more', async () => {
    const s = setup();
    const b = await search(s, { pattern: 'foo($$$ARGS)', language: 'ts' });
    const text = renderBriefing(b);
    expect(text).toContain('lib/c.ts:1');
    expect(text).toContain('src/b.ts:3');
    expect(text).toMatch(/\$ARGS = a, b/);
    expect(text).toMatch(/open more: src\/b\.ts#L3-L3/);
  });

  it('says plainly when nothing matches, and how a pattern is written', async () => {
    const s = setup();
    const b = await search(s, { pattern: 'nothingLikeThis($A)', language: 'ts' });
    expect(b.items).toEqual([]);
    expect(b.note).toMatch(/no match/i);
    expect(b.note).toMatch(/\$NAME/);
  });

  it('lists at most `limit` items and counts the rest', async () => {
    const s = setup();
    const b = await search(s, { pattern: 'console.log($A)', language: 'ts', limit: 2 });
    expect(b.items).toHaveLength(2);
    expect(b.more).toBe(1);
    expect(b.truncated).toBe(true);
  });

  it('caps the size of an answer however many matches there are', async () => {
    const long = `console.log(${'x'.repeat(150)});\n`;
    write('src/many.ts', long.repeat(60));
    const s = setup();
    const b = await search(s, { pattern: 'console.log($A)', language: 'ts', path: 'src/many.ts', limit: 20 });
    const size = JSON.stringify(b.items).length;
    expect(size).toBeLessThan(9000);
    expect(b.items.length).toBeLessThan(20);
    expect(b.more).toBeGreaterThan(0);
  });

  it('stops counting at the most matches it will read, and says the search was cut short', async () => {
    write('src/many.ts', 'foo(1);\n'.repeat(40));
    const s = setup({ deps: { maxMatches: 5 } });
    const b = await search(s, { pattern: 'foo($A)', language: 'ts', path: 'src/many.ts' });
    expect(b.items.length).toBeLessThanOrEqual(5);
    expect(b.truncated).toBe(true);
    expect(b.note).toMatch(/stopped after 5/);
  });

  it('opens more of a match through its handle, which stays inside the project folder', async () => {
    const s = setup();
    const b = await search(s, { pattern: 'foo($$$ARGS)', language: 'ts', path: 'src' });
    const h = parseHandle(b.items[0]?.handle ?? '');
    expect(h).toEqual({ rel: 'src/b.ts', from: 3, to: 3 });
  });
});

describe('scope: only files inside the notebook’s project folder', () => {
  it('refuses a path outside the folder before the program is started', async () => {
    const s = setup();
    mkdirSync(join(base, 'elsewhere'));
    for (const path of ['../outside', join(base, 'elsewhere'), 'src/../../x']) {
      const err = await search(s, { pattern: 'foo($A)', language: 'ts', path }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AncileError);
      expect((err as AncileError).code).toBe('code.outside_project');
    }
    expect(runs()).toEqual([]);
  });

  it('refuses when the notebook has no project folder', async () => {
    const s = setup({ project: false });
    const err = await search(s, { pattern: 'foo($A)', language: 'ts' }).catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.no_project');
  });

  it('looks only where it is told: one file, one folder, or the whole project', async () => {
    const s = setup();
    await search(s, { pattern: 'foo($A)', language: 'ts', path: 'lib' });
    await search(s, { pattern: 'foo($A)', language: 'ts' });
    const [one, all] = runs().map((r) => r.argv.slice(1).filter((a) => !a.startsWith('--')));
    // The program is told the real spelling of each folder (a temp folder is often reached by its short name).
    expect(one).toEqual([realpathSync.native(join(proj, 'lib'))]);
    expect(all).toEqual([realpathSync.native(proj)]);
  });

  it('keeps a limited folder to its allowed part', async () => {
    const s = setup({ roots: [join(proj, 'lib')] });
    const b = await search(s, { pattern: 'foo($A)', language: 'ts' });
    expect(b.items.map((i) => i.at)).toEqual(['lib/c.ts:1']);
    const err = await search(s, { pattern: 'foo($A)', language: 'ts', path: 'src' }).catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.outside_project');
  });

  it('drops a match the program reports outside the folder, never reads it, and says how many', async () => {
    const secret = join(base, 'secret.ts');
    writeFileSync(secret, 'foo("TOP-SECRET-VALUE");\n');
    const s = setup({ env: { FAKE_ASTGREP_MODE: 'outside', FAKE_ASTGREP_OUTSIDE: secret } });
    const b = await search(s, { pattern: 'foo($A)', language: 'ts' });
    expect(JSON.stringify(b)).not.toContain('TOP-SECRET-VALUE');
    expect(b.items.map((i) => i.at)).toEqual(['lib/c.ts:1']);
    expect(b.note).toMatch(/1 result is outside the project folder/);
  });
});

describe('how the program is run', () => {
  it('passes the pattern and language as one argument each, never as an option, and never asks it to write', async () => {
    const s = setup();
    await search(s, { pattern: '-U', language: 'typescript' });
    await search(s, { pattern: '--update-all', language: 'ts' });
    const all = runs();
    expect(all).toHaveLength(2);
    expect(all[0]?.argv.slice(0, 4)).toEqual(['run', '--pattern=-U', '--lang=ts', '--json=stream']);
    expect(all[1]?.argv).toContain('--pattern=--update-all');
    for (const r of all) {
      expect(r.argv).not.toContain('-U');
      expect(r.argv).not.toContain('--update-all');
      expect(r.argv.some((a) => a.startsWith('--rewrite'))).toBe(false);
    }
  });

  it('runs it from a folder of ours, so a project’s own sgconfig.yml is never read', async () => {
    write('sgconfig.yml', 'customLanguages: {}\n');
    const s = setup();
    await search(s, { pattern: 'foo($A)', language: 'ts' });
    const cwd = runs()[0]?.cwd ?? '';
    expect(cwd.toLowerCase()).toBe(realpathSync.native(join(base, 'data', 'astgrep')).toLowerCase());
  });

  it('hands the child to the stray registry for the length of the search, and lets it go', async () => {
    const s = setup();
    await search(s, { pattern: 'foo($A)', language: 'ts' });
    expect(owners.tracked).toHaveLength(1);
    expect(owners.ended).toHaveLength(1);
    expect(owners.ended[0]).toMatch(/^astgrep:/);
  });
});

describe('when the program cannot answer', () => {
  it('says ast-grep is not turned on when there is no program', async () => {
    const s = setup({ deps: { program: async () => null } });
    const err = await search(s, { pattern: 'foo($A)', language: 'ts' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AncileError);
    expect((err as AncileError).code).toBe('code.structure_off');
    expect((err as AncileError).hint).toMatch(/Settings/);
  });

  it('refuses an empty or oversized pattern and a language it does not know', async () => {
    const s = setup();
    const bad = async (args: Record<string, unknown>) =>
      ((await search(s, args).catch((e: unknown) => e)) as AncileError).code;
    expect(await bad({ pattern: '   ', language: 'ts' })).toBe('code.bad_pattern');
    expect(await bad({ pattern: 'x'.repeat(2001), language: 'ts' })).toBe('code.bad_pattern');
    expect(await bad({ pattern: 'foo($A)', language: 'klingon' })).toBe('code.bad_language');
    expect(await bad({ pattern: 'foo($A)', language: '--help' })).toBe('code.bad_language');
    expect(runs()).toEqual([]);
  });

  it('turns a pattern that does not parse into a typed error that says what it takes', async () => {
    const s = setup({ env: { FAKE_ASTGREP_MODE: 'fail' } });
    const err = await search(s, { pattern: 'foo(', language: 'ts' }).catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.structure_failed');
    expect((err as AncileError).detail).toMatch(/Cannot parse/);
    expect((err as AncileError).hint).toMatch(/\$\$\$NAME/);
  });

  it('gives up on a program that does not answer in time and ends it', async () => {
    const s = setup({ env: { FAKE_ASTGREP_MODE: 'hang' }, deps: { timeoutMs: 400 } });
    const err = await search(s, { pattern: 'foo($A)', language: 'ts' }).catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.structure_timed_out');
    const pid = owners.tracked[0] as number;
    await new Promise((r) => setTimeout(r, 400));
    expect(() => process.kill(pid, 0)).toThrow();
    expect(owners.ended).toHaveLength(1);
  });

  it('says so when what it printed is not ast-grep’s output', async () => {
    const s = setup({ env: { FAKE_ASTGREP_MODE: 'garbage' } });
    const err = await search(s, { pattern: 'foo($A)', language: 'ts' }).catch((e: unknown) => e);
    expect((err as AncileError).code).toBe('code.structure_failed');
    expect((err as AncileError).detail).toMatch(/not.*output/i);
  });
});
